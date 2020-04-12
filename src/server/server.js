const express = require('express');
const socketio = require('socket.io');
const Constants = require('../shared/constants');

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

app.get('/', function(req, res){
  res.sendFile('client/html/index.html', { root: __dirname + '/..' });
});

// Listen for socket.io connections
/*io.on('connection', function(socket){
    console.log('a user connected');
    socket.on('disconnect', function(){
      console.log('user disconnected');
    });

    /*socket.on('chat message', function(msg){
      console.log('message: ' + msg);
      io.emit('chat message', msg);
    });* /

    socket.on('create', function(room) {
      console.log(room);
      socket.join(room);
    });

});*/
// attach Socket.io to our HTTP server

// handle incoming connections from clients
io.sockets.on('connection', function(socket) {
    console.log('a user connected');

    socket.on('disconnect', function(){
      console.log('user disconnected');
    });
    
    // once a client has connected, we expect to get a ping from them saying what room they want to join
    socket.on('room', function(room) {
        console.log(room);
        socket.join(room);
        glob_room = room;
    });

    socket.on('message_out', function(msg) {
      console.log(msg);
      io.sockets.in(msg.channel).emit('message_in', msg.msg);
    });
});

/* now, it's easy to send a message to just the clients in a given room
room = "abc123";
io.sockets.in(room).emit('message', 'what is going on, party people?');

// this message will NOT go to the client defined above
io.sockets.in('foobar').emit('message', 'anyone in this room yet?');*/