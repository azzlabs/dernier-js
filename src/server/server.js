const express = require('express');
const socketio = require('socket.io');
const Constants = require('../shared/constants');

// Setup an Express server
const app = express();
app.use(express.static('public'));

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
io.on('connection', function(socket){
    console.log('a user connected');
    socket.on('disconnect', function(){
      console.log('user disconnected');
    });
    socket.on('chat message', function(msg){
        console.log('message: ' + msg);
        io.emit('chat message', msg);
      });

});