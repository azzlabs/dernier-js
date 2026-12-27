const crypto = require('crypto');
const cards = require('../shared/cards.json');

const TOKEN_REGEX = /^[a-f0-9]{64}$/;
const SCRYPT_KEYLEN = 32;

class Rooms {
    // legacy_salt is only used to verify (and then upgrade) password hashes created before the scrypt migration
    constructor (helper_class, legacy_salt) {
        this.db = helper_class;
        this.legacy_salt = legacy_salt;
    }

    // Called on every room join attempt
    // on_success receives (db_room, user_index): no per-connection state is kept on this shared instance
    roomSetup(client_data, callback, on_success) {
        const self = this;

        if (!client_data || typeof client_data.room !== 'string' || typeof client_data.token !== 'string' ||
            !TOKEN_REGEX.test(client_data.token)) {
            // Legacy (predictable) tokens are rejected as well: the user has to log in again to get a new one
            callback(true, false);
            return;
        }
        const room_id = this.db.parseObjectId(client_data.room);
        if (!room_id) {
            callback(true, false);
            return;
        }

        this.db.findRoom({ _id: room_id, 'room_users.token': client_data.token }, function(db_room) {
            if (!db_room) {
                callback(true, false);
                return;
            }
            const user_index = db_room.room_users.findIndex(x => x.token === client_data.token);
            if (user_index < 0) {
                callback(true, false);
                return;
            }

            self.ensureInviteCode(db_room, function(invite_code) {
                const user = db_room.room_users[user_index];
                var deck = [];
                (user.cur_deck || []).forEach(elem => {
                    deck.push({ id: elem, type: cards[elem].type, color: cards[elem].color });
                });
                const history = db_room.deck_history || [];
                var last_card = history.length > 0 ? cards[history[history.length - 1]] : -1;

                var players = [];
                db_room.room_users.forEach(player => {
                    players.push({ player_name: player.username, cards: (player.cur_deck || []).length, stats: player.stats });
                });
                const owner = db_room.room_users.find(x => x.role == 'master');

                callback(false, { room: db_room.room_name,
                                    user_name: user.username,
                                    user_role: user.role,
                                    invite_code: invite_code,
                                    cur_deck: deck,
                                    room_info: db_room.room_info,
                                    last_used_card: last_card,
                                    players: players,
                                    stats: {
                                        RoomName: db_room.room_name,
                                        Remaining: db_room.deck_remaining,
                                        Used: history.length,
                                        Players: db_room.room_users.length,
                                        Games: db_room.room_info.games_played,
                                        Owner: owner ? owner.username : ''
                                    }});
                on_success(db_room, user_index);
            });
        });
    }

    // Rooms created before invite codes existed get one the first time a member opens the board
    ensureInviteCode(db_room, callback) {
        if (typeof db_room.invite_code === 'string') {
            callback(db_room.invite_code);
            return;
        }
        const invite_code = this.randomToken(16);
        this.db.updateRoom({ _id: db_room._id, invite_code: { $exists: false } }, { $set: { invite_code: invite_code } }, () => {
            // Re-read in case another member generated it concurrently
            this.db.findRoom({ _id: db_room._id }, function(room) {
                callback(room && room.invite_code ? room.invite_code : invite_code);
            });
        });
    }

    findRoomByInvite(invite_code, callback) {
        if (typeof invite_code !== 'string' || !/^[a-f0-9]{32}$/.test(invite_code)) {
            callback(null);
            return;
        }
        this.db.findRoom({ invite_code: invite_code }, callback);
    }

    // Called on every athentication attempt (login page)
    firstAuth(auth_data, callback, on_newRoom, on_newPlayer) {
        const self = this;

        if (!auth_data || typeof auth_data !== 'object') {
            callback(false, 'err', 'Invalid request');
            return;
        }

        // Controlli input
        if (!this.testInput(auth_data.room_name, true)) {
            callback(false, 'err', `The room name must be longer than 3 characters and shorter (or equal) than 20 chars.<br>
                It also can contain only uppercase or lowecase letters, numbers or the symbols "-" or "_"`);
            return;
        }
        if (!this.testInput(auth_data.user_name, true)) {
            callback(false, 'err', `The user name must be longer than 3 characters and shorter (or equal) than 20 chars.<br>
                It also can contain only uppercase or lowecase letters, numbers or the symbols "-" or "_"`);
            return;
        }
        if (!this.testInput(auth_data.user_pw)) {
            callback(false, 'err', `The user password must be longer than 3 characters and shorter (or equal) than 20 chars.`);
            return;
        }
        const has_invite = typeof auth_data.invite_code === 'string' && auth_data.invite_code.length > 0;
        if (!(auth_data.action == 'joinroom' && has_invite) && !this.testInput(auth_data.room_pw)) {
            callback(false, 'err', `The room password must be longer than 3 characters and shorter (or equal) than 20 chars.`);
            return;
        }

        if (auth_data.action == 'joinroom') {
            this.db.findRoom({ room_name: auth_data.room_name }, function(db_room) {
                if (!db_room) {
                    callback(false, 'err', 'Room does not exist');
                    return;
                }

                self.checkRoomAccess(db_room, auth_data, function(room_ok, room_update) {
                    if (!room_ok) {
                        callback(false, 'err', has_invite ? 'Invalid invite link' : 'Wrong room password');
                        return;
                    }

                    const user_index = db_room.room_users.findIndex(x => x.username === auth_data.user_name);

                    if (user_index > -1) {
                        const found_user = db_room.room_users[user_index];
                        self.verifyPassword(auth_data.user_pw, found_user.password, function(pw_ok, needs_rehash) {
                            if (!pw_ok) {
                                callback(false, 'err', 'Wrong user password');
                                return;
                            }

                            const finish = function(update) {
                                // Upgrade predictable legacy tokens to random ones
                                var token = found_user.token;
                                if (typeof token !== 'string' || !TOKEN_REGEX.test(token)) {
                                    token = self.randomToken();
                                    update[`room_users.${user_index}.token`] = token;
                                }
                                self.applyUpdate(db_room._id, update, room_update, function() {
                                    callback({ room_id: db_room._id, token: token }, 'ok', 'Joining room');
                                });
                            };

                            if (needs_rehash) {
                                self.hashPassword(auth_data.user_pw, function(err, hashpw) {
                                    const update = {};
                                    if (!err) update[`room_users.${user_index}.password`] = hashpw;
                                    finish(update);
                                });
                            } else finish({});
                        });
                    } else {
                        self.hashPassword(auth_data.user_pw, function(err, hashpw) {
                            if (err) {
                                callback(false, 'err', 'Internal error');
                                return;
                            }
                            const user_token = self.randomToken();
                            const user = {
                                username: auth_data.user_name, password: hashpw, token: user_token, role: 'player', cur_deck: [], connected: false, stats: { won: 0 }
                            }

                            self.applyUpdate(db_room._id, {}, room_update, function() {
                                self.db.updateRoom({ _id: db_room._id }, {
                                        $push: { room_users: user }
                                    }, function() {
                                        on_newPlayer(user, db_room);
                                        callback({ room_id: db_room._id, token: user_token, new_player: true }, 'ok', 'User created. Joining room');
                                    }
                                );
                            });
                        });
                    }
                });
            });
        } else if (auth_data.action == 'newroom') {
            this.db.findRoom({ room_name: auth_data.room_name }, function(db_room) {
                if (db_room) {
                    callback(false, 'err', 'Room already exists');
                    return;
                }

                self.hashPassword(auth_data.user_pw, function(err, hashpw) {
                    if (err) { callback(false, 'err', 'Internal error'); return; }

                    self.hashPassword(auth_data.room_pw, function(err, room_hash) {
                        if (err) { callback(false, 'err', 'Internal error'); return; }

                        const user_token = self.randomToken();

                        self.db.insertRoom({
                            room_name: auth_data.room_name,
                            room_password_hash: room_hash,
                            invite_code: self.randomToken(16),
                            room_users: [
                                { username: auth_data.user_name, password: hashpw, token: user_token, role: 'master', cur_deck: [], connected: false, stats: { won: 0 } }
                            ],
                            room_info: {
                                games_played: 0,
                                cur_player: { pos: 0, name: auth_data.user_name },
                                invert_direction: false,
                                skip_next: false
                            }
                        }, function(doc) {
                            if (!doc) {
                                callback(false, 'err', 'Cannot create room');
                                return;
                            }
                            on_newRoom(doc);
                            callback({ room_id: doc.insertedId, token: user_token }, 'ok', 'Created room');
                        });
                    });
                });
            });
        } else {
            callback(false, 'err', 'Invalid action');
        }
    }

    // Checks the room password or the invite code.
    // Calls back with (ok, room_update), where room_update migrates a legacy plaintext room password to a hash
    checkRoomAccess(db_room, auth_data, callback) {
        if (typeof auth_data.invite_code === 'string' && auth_data.invite_code.length > 0) {
            callback(typeof db_room.invite_code === 'string' && this.safeEqual(auth_data.invite_code, db_room.invite_code), null);
            return;
        }

        if (typeof db_room.room_password_hash === 'string') {
            this.verifyPassword(auth_data.room_pw, db_room.room_password_hash, function(ok) { callback(ok, null); });
        } else if (typeof db_room.room_password === 'string') {
            // Legacy room with a plaintext password
            if (!this.safeEqual(auth_data.room_pw, db_room.room_password)) {
                callback(false, null);
                return;
            }
            this.hashPassword(auth_data.room_pw, function(err, room_hash) {
                callback(true, err ? null : { $set: { room_password_hash: room_hash }, $unset: { room_password: '' } });
            });
        } else {
            callback(false, null);
        }
    }

    // Applies a $set on user fields merged with an optional room-level migration update
    applyUpdate(room_id, user_set, room_update, callback) {
        const update = {};
        const set = Object.assign({}, user_set, room_update && room_update.$set ? room_update.$set : {});
        if (Object.keys(set).length > 0) update.$set = set;
        if (room_update && room_update.$unset) update.$unset = room_update.$unset;

        if (Object.keys(update).length === 0) {
            callback();
            return;
        }
        this.db.updateRoom({ _id: room_id }, update, function() { callback(); });
    }

    hashPassword(password, callback) {
        const salt = crypto.randomBytes(16);
        crypto.scrypt(password, salt, SCRYPT_KEYLEN, function(err, key) {
            if (err) callback(err);
            else callback(null, `scrypt$${salt.toString('hex')}$${key.toString('hex')}`);
        });
    }

    // Calls back with (ok, needs_rehash)
    verifyPassword(password, stored, callback) {
        const self = this;

        if (typeof password !== 'string' || typeof stored !== 'string') {
            callback(false, false);
            return;
        }

        if (stored.startsWith('scrypt$')) {
            const parts = stored.split('$');
            if (parts.length !== 3) {
                callback(false, false);
                return;
            }
            const expected = Buffer.from(parts[2], 'hex');
            crypto.scrypt(password, Buffer.from(parts[1], 'hex'), expected.length, function(err, key) {
                callback(!err && key.length === expected.length && crypto.timingSafeEqual(key, expected), false);
            });
        } else {
            // Legacy sha256(password + global salt)
            const legacy = crypto.createHash('sha256').update(password + this.legacy_salt).digest('hex');
            const ok = self.safeEqual(legacy, stored);
            callback(ok, ok);
        }
    }

    safeEqual(a, b) {
        if (typeof a !== 'string' || typeof b !== 'string') return false;
        const buf_a = Buffer.from(a);
        const buf_b = Buffer.from(b);
        return buf_a.length === buf_b.length && crypto.timingSafeEqual(buf_a, buf_b);
    }

    randomToken(bytes = 32) {
        return crypto.randomBytes(bytes).toString('hex');
    }

    testInput(string, test_regex = false) {
        if (typeof string !== 'string') return false;
        if (string.length < 3 || string.length > 20) return false;
        if (test_regex) {
            return /^[A-Za-z0-9_-]+$/.test(string);
        } else return true;
    }
}

module.exports = Rooms;
