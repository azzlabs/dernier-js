class dbHelper {
    constructor(config) {
        this.mongo = require('mongodb');
        this.MongoClient = this.mongo.MongoClient;
        // Load config
        this.mongo_url = config.url;
        this.mongo_db_name = config.db_name;
        // Collection names
        this.rooms_collection = 'rooms';
        // Shared client, created lazily on first use and reused afterwards
        this.client_promise = null;
    }

    findRoom(query, callback) {
        this.withCollection(callback, null, function(col, done) {
            col.findOne(query, done);
        });
    }
    insertRoom(document, callback) {
        this.withCollection(callback, null, function(col, done) {
            col.insertOne(document, done);
        });
    }
    updateRoom(query, document, callback) {
        this.withCollection(callback, null, function(col, done) {
            col.updateOne(query, document, done);
        });
    }

    // Runs an operation on the rooms collection. On database errors the callback receives
    // `fallback` instead of throwing, and exceptions raised inside the callback are logged
    // instead of crashing the whole process.
    withCollection(callback, fallback, operation) {
        const self = this;

        this.getClient().then(function(client) {
            const col = client.db(self.mongo_db_name).collection(self.rooms_collection);
            operation(col, function(err, result) {
                if (err) {
                    console.log('MongoDB error:', err.toString());
                    self.safeCall(callback, fallback);
                } else {
                    self.safeCall(callback, result);
                }
            });
        }).catch(function(err) {
            console.log('MongoDB connection error:', err.toString());
            self.safeCall(callback, fallback);
        });
    }

    safeCall(callback, value) {
        if (typeof callback !== 'function') return;
        try {
            callback(value);
        } catch (e) {
            console.log('Error while handling database result:', e);
        }
    }

    getClient() {
        const self = this;

        if (!this.client_promise) {
            this.client_promise = this.MongoClient.connect(this.mongo_url, { useNewUrlParser: true, useUnifiedTopology: true })
                .catch(function(err) {
                    // Allow a new connection attempt on the next operation
                    self.client_promise = null;
                    throw err;
                });
        }
        return this.client_promise;
    }

    // Parse string into a MongoDB object id
    parseObjectId(id_string) {
        if (id_string instanceof this.mongo.ObjectId) return id_string;
        if (typeof id_string !== 'string' || !this.mongo.ObjectId.isValid(id_string)) return null;

        try {
            return new this.mongo.ObjectId(id_string);
        } catch (e) {
            return null;
        }
    }
}

module.exports = dbHelper;
