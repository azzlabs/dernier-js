const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

// Fields mirrored into their own (indexed, unique) columns for fast lookups.
// The whole room document is stored as JSON in the `data` column.
const INDEXED_FIELDS = { _id: 'id', room_name: 'room_name', invite_code: 'invite_code' };
const ID_REGEX = /^[a-f0-9]{24}$/;

// SQLite storage for rooms.
// It keeps the small document-style API used by the rest of the server (findRoom / insertRoom / updateRoom
// with $set, $unset, $inc, $push, $pull and $pop update operators), so callers don't need to know about SQL.
class dbHelper {
    constructor(config) {
        const db_path = path.resolve(__dirname, '../..', config.path);
        fs.mkdirSync(path.dirname(db_path), { recursive: true });

        this.db = new DatabaseSync(db_path);
        this.db.exec(`
            PRAGMA journal_mode = WAL;
            CREATE TABLE IF NOT EXISTS rooms (
                id          TEXT PRIMARY KEY,
                room_name   TEXT NOT NULL UNIQUE,
                invite_code TEXT UNIQUE,
                data        TEXT NOT NULL
            );
        `);

        this.statements = {
            insert: this.db.prepare('INSERT INTO rooms (id, room_name, invite_code, data) VALUES (?, ?, ?, ?)'),
            update: this.db.prepare('UPDATE rooms SET room_name = ?, invite_code = ?, data = ? WHERE id = ?'),
            all: this.db.prepare('SELECT data FROM rooms')
        };
        Object.keys(INDEXED_FIELDS).forEach(field => {
            this.statements['by_' + field] = this.db.prepare(`SELECT data FROM rooms WHERE ${INDEXED_FIELDS[field]} = ?`);
        });
    }

    findRoom(query, callback) {
        this.run(callback, null, () => this.findDocument(query));
    }

    insertRoom(document, callback) {
        this.run(callback, null, () => {
            const doc = this.clone(document);
            doc._id = crypto.randomBytes(12).toString('hex');
            this.statements.insert.run(doc._id, doc.room_name, this.column(doc.invite_code), JSON.stringify(doc));
            return { insertedId: doc._id };
        });
    }

    updateRoom(query, update, callback) {
        this.run(callback, null, () => {
            // Read-modify-write inside a transaction, so concurrent updates can't overwrite each other
            this.db.exec('BEGIN IMMEDIATE');
            try {
                const doc = this.findDocument(query);
                if (!doc) {
                    this.db.exec('COMMIT');
                    return { matchedCount: 0, modifiedCount: 0 };
                }
                this.applyUpdate(doc, update);
                this.statements.update.run(doc.room_name, this.column(doc.invite_code), JSON.stringify(doc), doc._id);
                this.db.exec('COMMIT');
                return { matchedCount: 1, modifiedCount: 1 };
            } catch (e) {
                this.db.exec('ROLLBACK');
                throw e;
            }
        });
    }

    // Validates a room id coming from the client. The name is kept for compatibility with the callers.
    parseObjectId(id_string) {
        return typeof id_string === 'string' && ID_REGEX.test(id_string) ? id_string : null;
    }

    // Runs a database operation and delivers its result asynchronously, like the previous driver did.
    // On errors the callback receives `fallback`, and exceptions raised inside the callback are logged
    // instead of crashing the whole process.
    run(callback, fallback, operation) {
        var result = fallback;
        try {
            result = operation();
        } catch (e) {
            console.log('Database error:', e.toString());
            result = fallback;
        }
        setImmediate(() => {
            if (typeof callback !== 'function') return;
            try {
                callback(result);
            } catch (e) {
                console.log('Error while handling database result:', e);
            }
        });
    }

    findDocument(query) {
        const keys = Object.keys(query || {});
        const indexed = keys.find(key => INDEXED_FIELDS.hasOwnProperty(key));

        var rows;
        if (indexed) {
            const value = query[indexed];
            // Only plain strings can match an indexed column (no operators, no objects)
            if (typeof value !== 'string') return null;
            rows = [this.statements['by_' + indexed].get(value)].filter(Boolean);
        } else {
            rows = this.statements.all.all();
        }

        for (const row of rows) {
            const doc = JSON.parse(row.data);
            if (keys.every(key => this.matches(doc, key.split('.'), query[key]))) return doc;
        }
        return null;
    }

    // Equality match on a dotted path. Arrays along the path match if any element matches
    // (e.g. 'room_users.token' finds the room with a user owning that token).
    // Query values are compared by value only: operators like $ne are not supported.
    matches(value, segments, expected) {
        if (segments.length === 0) return this.equals(value, expected);
        if (value === null || value === undefined) return false;

        const [head, ...rest] = segments;
        if (Array.isArray(value) && !/^\d+$/.test(head))
            return value.some(item => this.matches(item, segments, expected));
        if (typeof value !== 'object') return false;
        return this.matches(value[head], rest, expected);
    }

    applyUpdate(doc, update) {
        Object.keys(update).forEach(operator => {
            const fields = update[operator];

            Object.keys(fields).forEach(field_path => {
                const value = this.clone(fields[field_path]);
                const { parent, key } = this.resolve(doc, field_path);

                switch (operator) {
                    case '$set':
                        parent[key] = value;
                        break;
                    case '$unset':
                        if (Array.isArray(parent)) parent[key] = null;
                        else delete parent[key];
                        break;
                    case '$inc':
                        parent[key] = (parent[key] || 0) + value;
                        break;
                    case '$push':
                        if (parent[key] === undefined) parent[key] = [];
                        this.assertArray(parent[key], field_path);
                        parent[key].push(value);
                        break;
                    case '$pull':
                        if (parent[key] === undefined) break;
                        this.assertArray(parent[key], field_path);
                        parent[key] = parent[key].filter(item => !this.equals(item, value));
                        break;
                    case '$pop':
                        if (parent[key] === undefined) break;
                        this.assertArray(parent[key], field_path);
                        if (value === -1) parent[key].shift();
                        else parent[key].pop();
                        break;
                    default:
                        throw new Error(`Unsupported update operator ${operator}`);
                }
            });
        });
    }

    // Walks a dotted path, creating intermediate objects when missing, and returns the container of the last segment
    resolve(doc, field_path) {
        const segments = field_path.split('.');
        if (segments.some(s => s === '__proto__' || s === 'constructor' || s === 'prototype'))
            throw new Error(`Invalid field ${field_path}`);
        const key = segments.pop();
        var parent = doc;

        segments.forEach(segment => {
            if (parent[segment] === undefined || parent[segment] === null) parent[segment] = {};
            parent = parent[segment];
            if (typeof parent !== 'object') throw new Error(`Cannot traverse ${field_path}`);
        });
        return { parent, key };
    }

    assertArray(value, field_path) {
        if (!Array.isArray(value)) throw new Error(`${field_path} is not an array`);
    }

    equals(a, b) {
        return JSON.stringify(a) === JSON.stringify(b);
    }

    clone(value) {
        return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
    }

    column(value) {
        return typeof value === 'string' ? value : null;
    }
}

module.exports = dbHelper;
