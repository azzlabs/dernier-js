const express = require('express');
const socketio = require('socket.io');
const mongo = require('mongodb');
const mongodb = mongo.MongoClient;
const crypto = require('crypto');
const constants = {
  database: {
    url: 'mongodb://localhost:27017/',
    db_name: 'dernier-js'
  },
  pw_salts: ['lis3dfh4ail5hj', 'zf49085uuiwhfn', '9foshdnfahsd8d']
}
// const Constants = require('../shared/constants');

// Setup an Express server
const app = express();
app.use('/public', express.static('public', { root: __dirname + '/../..' }));

//app.use(express.static('dist'));

// Listen on port
const port = process.env.PORT || 3000;

const server = app.listen(port);
console.log(`Server listening on port ${port}`);

// Setup socket.io
const io = socketio(server);

app.set('view engine', 'ejs');
app.set('views', __dirname + '/views');

app.get('/board', (req, res) => {
  res.render('template/main_template', { viewname: 'board', options: false });
});

app.get('/', function(req, res){
  res.render('template/main_template', { viewname: 'index', options: false });
});

// handle incoming connections from clients
io.sockets.on('connection', function(socket) {
    console.log('a user connected');

    socket.on('disconnect', function() {
      console.log('user disconnected');
    });
    
    // once a client has connected, we expect to get a ping from them saying what room they want to join
    socket.on('room', function(client_data, callback) {
      console.log(client_data);

      mongodb.connect(constants.database.url, { useNewUrlParser: true, useUnifiedTopology: true }, function(err, db) {
        console.log('Connected to mongodb');
        if (err) throw err;

        const dbo = db.db(constants.database.db_name);
        const dbo_rooms = dbo.collection('rooms');
        var obj_id;
        try {
          obj_id = new mongo.ObjectId(client_data.room);
        } catch (e) {
          console.log('Cannot parse document id.', e.toString());
        }
        dbo_rooms.findOne({ _id: obj_id, 'room_users.token': client_data.token }, function(err, db_room) {
          if (err) throw err;

          if (db_room) {
            socket.join(db_room._id);
            callback(false, { room: db_room.room_name });
          } else {
            callback(true, false);
          }
        });
      });
    });

    socket.on('check_auth', function(auth_data, callback) {
      mongodb.connect(constants.database.url, { useNewUrlParser: true, useUnifiedTopology: true }, function(err, db) {
        console.log('Connected to mongodb');

        if (err) throw err;
        const dbo = db.db(constants.database.db_name);
        const dbo_rooms = dbo.collection('rooms');
        dbo_rooms.findOne({ room_name: auth_data.room_name }, function(err, db_room) {
          if (err) throw err;

          if (auth_data.action == 'joinroom') {
            if (db_room) {
              if (db_room.room_password == auth_data.room_pw) {
                const found_user = db_room.room_users.find(x => x.username == auth_data.user_name);
                // console.log(found_user);

                if (found_user) {
                  if (found_user.password == getHash(auth_data.user_pw + constants.pw_salts[0])) {
                    callback({ room_id: db_room._id, token: found_user.token }, 'ok', 'Joining room');
                  } else {
                    callback(false, 'err', 'Wrong user password');
                  }
                  db.close();
                } else {
                  // Kill gabbo and close db
                  const hashpw = getHash(auth_data.user_pw + constants.pw_salts[0]);
                  const user_token = getHash(auth_data.room_name + db_room.room_users.length, 'md5');
                  dbo_rooms.updateOne({ _id: new mongo.ObjectId(db_room._id) }, {
                    $push: {
                      room_users: {
                        username: auth_data.user_name, password: hashpw, token: user_token, role: 'player', connected: false, stats: { won: 0 }
                      }
                    }
                  }, function(err, doc) {
                    if (err) console.log(err);
                    callback({ room_id: db_room._id, token: user_token }, 'ok', 'User created. Joining room');
                    db.close();
                  });
                }
              } else {
                callback(false, 'err', 'Wrong room password');
                db.close();
              }
            } else {
              callback(false, 'err', 'Room does not exist');
              db.close();
            }
          } else if (auth_data.action == 'newroom') {
            if (db_room) {
              callback(false, 'err', 'Room already exists');
              db.close();

            } else {
              const hashpw = getHash(auth_data.user_pw + constants.pw_salts[0]);
              const user_token = getHash(auth_data.room_name + '0', 'md5');
              dbo_rooms.insertOne({
                room_name: auth_data.room_name,
                room_password: auth_data.room_pw,
                room_users: [
                  { username: auth_data.user_name, password: hashpw, token: user_token, role: 'master', connected: false, stats: { won: 0 } }
                ]
              }, function(err, doc) {
                if (err) console.log(err);
                callback({ room_id: doc.insertedId, token: user_token }, 'ok', 'Created room');
                db.close();
              });
            }
          }
        });
      });
    });

    socket.on('message_out', function(msg) {
      console.log(msg);

      mongodb.connect(constants.database.url, { useNewUrlParser: true, useUnifiedTopology: true }, function(err, db) {
        console.log('Connected to mongodb');
        if (err) throw err;

        const dbo = db.db(constants.database.db_name);
        const dbo_rooms = dbo.collection('rooms');
        var obj_id;
        try {
          obj_id = new mongo.ObjectId(msg.auth.room);
        } catch (e) {
          console.log('Cannot parse document id.', e.toString());
        }
        dbo_rooms.findOne({ _id: obj_id, 'room_users.token': msg.auth.token }, function(err, db_room) {
          if (err) throw err;

          if (db_room) {
            const user = db_room.room_users.find(x => x.token == msg.auth.token);
            io.sockets.in(msg.auth.room).emit('message_in', user.username + ': ' + msg.msg);
          }
        });
      });
    });
});

function getHash(string, method = 'sha256') {
  return crypto.createHash(method).update(string).digest('hex');
}

/* now, it's easy to send a message to just the clients in a given room
room = "abc123";
io.sockets.in(room).emit('message', 'what is going on, party people?');

// this message will NOT go to the client defined above
io.sockets.in('foobar').emit('message', 'anyone in this room yet?');*/