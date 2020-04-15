class dbHelper {
    constructor(config) {
        this.mongo = require('mongodb');
        this.MongoClient = this.mongo.MongoClient;
        // Load config
        this.mongo_url = config.url;
        this.mongo_db_name = config.db_name;
        // Collection names
        this.rooms_collection = 'rooms';
        this.db_resource = null;
    }

    findRoom(query, callback) {
        const self = this;
        
        this.mongoTransaction(function(db) {
            db.db(self.mongo_db_name).collection(self.rooms_collection).findOne(query, function(err, room) { 
                if (err) throw err;
                callback(room);

                db.close();
            });
        });
    }
    insertRoom(document, callback) {
        const self = this;

        this.mongoTransaction(function(db) {
            db.db(self.mongo_db_name).collection(self.rooms_collection).insertOne(document, function(err, room) { 
                if (err) throw err;
                callback(room);

                db.close();
            });
        });
    }
    updateRoom(query, document, callback) {
        const self = this;

        this.mongoTransaction(function(db) {
            db.db(self.mongo_db_name).collection(self.rooms_collection).updateOne(query, document, function(err, room) { 
                if (err) throw err;
                callback(room);

                db.close();
            });
        });
    }

    // Executes a database transaction with MongoDB
    mongoTransaction(callback) {
        const self = this;

        try {
            this.MongoClient.connect(this.mongo_url, { useNewUrlParser: true, useUnifiedTopology: true }, function(err, res) {
                if (err) {
                    console.log('MongoDB error:', err);
                } else {
                    callback(res);
                }
                // console.log('Connected to MongoDB');
            });
        } catch (err) {
            console.log('MongoDB error:', err.toString);
        }
    }

    // Parse string into a MongoDB object id
    parseObjectId(id_string) {
        var id_object = null;
        try {
            id_object = new this.mongo.ObjectId(id_string);
        } catch (e) {
            console.log('Cannot parse document id.', e.toString());
        }
        return id_object;
    }
}

module.exports = dbHelper;