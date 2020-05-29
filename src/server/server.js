const express = require('express');
const socketio = require('socket.io');
const dbHelper = require('./database_helper.js');
const MDParser = require('./markdown_parser.js');
const roomsHelper = require('./rooms.js');
const gameHelper = require('./game.js');
const Config = require('./config.js');
const constants = new Config().config;
const db = new dbHelper(constants.database);
const rooms = new roomsHelper(db, constants.salt);
const game = new gameHelper(db);
const md = new MDParser();

// Setup an Express server
const app = express();
app.use('/public', express.static('public', { root: __dirname + '/../..' }));
app.use('/favicon.ico', express.static('public/favicon.ico', { root: __dirname + '/../..' }));

// Listen on port
const port = constants.port;

const server = app.listen(port);
console.log(`Server listening on port ${port}`);

// Setup socket.io
const io = socketio(server);

app.set('view engine', 'ejs');
app.set('views', __dirname + '/views');

app.get('/', function(req, res) {
  res.render('template/main_template', { viewname: 'index', options: false, viewport: true });
});
app.get('/join/:room_id', function(req, res) {
  db.findRoom({ _id: db.parseObjectId(req.params.room_id) }, function(db_room) {
    var options_return = { room_ok: false };
    if (db_room) {
      options_return = { room_ok: true, user: db_room.room_name, pw: db_room.room_password };
    }
    res.render('template/main_template', { viewname: 'index', options: options_return, viewport: true });
  });
});

app.get('/board', (req, res) => {
  res.render('template/main_template', { viewname: 'board', options: false, viewport: true });
});

app.get('/:mdfile', function(req, res) {
  const fs = require('fs');
  const pages = {
    info: { viewname: 'md_pages', options: 'README.md', viewport: true },
    rules: { viewname: 'md_pages', options: 'src/server/views/uno_rules.md', viewport: true },
    changelog: { viewname: 'md_pages', options: 'CHANGELOG.md', viewport: true },
    error_404: { viewname: 'md_pages', options: 'src/server/views/404.md', viewport: true }
  };

  if (!pages.hasOwnProperty(req.params.mdfile)) 
    req.params.mdfile = 'error_404';

  fs.readFile(pages[req.params.mdfile].options, function(err, buf) {
    if (err) {
      pages[req.params.mdfile].options = md.parse(err.toString());
      res.render('template/main_template', pages[req.params.mdfile]);
    } else {
      pages[req.params.mdfile].options = md.parse(buf.toString());
      res.render('template/main_template', pages[req.params.mdfile]);
    }
  });
});

// Handle incoming connections from clients
io.sockets.on('connection', function(socket) {
    var cooldown = true;
    var room_data = {};
    var user_index = -1;

    console.log('A user connected');
    
    socket.on('room', function(client_data, callback) {
      rooms.roomSetup(client_data, callback, function(room) {
        socket.join(room._id);
        room_data = rooms.room_data;
        user_index = rooms.user_index;
        io.sockets.in(room._id).emit('message_in', room_data.room_users[user_index].username + ' joined the room');
      });
    });

    socket.on('check_auth', function(auth_data, callback) {
      rooms.firstAuth(auth_data, callback, function(new_room) {
        // Reset room on room creation
        game.resetBoard(new_room.insertedId, function() { console.log('Room created: ' + new_room.insertedId); });
      }, function(player, room) {
        io.sockets.in(room._id).emit('board_update', { event: 'player_join', 
                                                      player: { player_name: player.username, stats: player.stats },
                                                      stats: { Players: room.room_users.length + 1 } });
      });
    });

    socket.on('message_out', function(msg) {
      if (!canExec()) return;

      db.findRoom({ _id: db.parseObjectId(msg.auth.room), 'room_users.token': msg.auth.token }, function(db_room) {
        if (db_room) {
          const user = db_room.room_users.find(x => x.token == msg.auth.token);
          if (msg.msg.length > 0 && msg.msg.length < 51)
            io.sockets.in(msg.auth.room).emit('message_in', user.username + ': ' + msg.msg);
        }
      });
    });

    socket.on('reset_board', function(data) {
      if (!canExec()) return;

      if (room_data.room_users[user_index].role != 'master') return;

      game.resetBoard(room_data._id, function() {
        db.findRoom({ _id: db.parseObjectId(room_data._id) }, function(db_room) {
          var players = [];
          db_room.room_users.forEach(player => {
            players.push({ player_name: player.username, cards: player.cur_deck.length, stats: player.stats });
          });
          const last_card = db_room.deck_history.length > 0 ? game.cards[db_room.deck_history[db_room.deck_history.length - 1]] : -1;
          io.sockets.in(room_data._id).emit('board_update', { event: 'reset_room',  stats: { Players: db_room.room_users.length + 1,
                                                                                              Remaining: db_room.deck_remaining,
                                                                                              Used: db_room.deck_history.length,
                                                                                              Players: db_room.room_users.length,
                                                                                              Games: db_room.room_info.games_played },
                                                                                            room_info: db_room.room_info, players: players,
                                                                                            last_used_card: last_card});
          io.sockets.in(room_data._id).emit('message_in', room_data.room_users[user_index].username + ' reset the room');
        });
      });
    });

    socket.on('use_card', function(data, callback) {
      if (!canExec()) return;

      game.useCard(room_data._id, user_index, data.used_card_id, function(card_id, used_card, triggers) {
        db.findRoom({ _id: db.parseObjectId(room_data._id) }, function(db_room) {
          io.sockets.in(room_data._id).emit('board_update', { event: 'card_used', 
                                                                withdrawn: false,
                                                                stats: { Players: db_room.room_users.length + 1,
                                                                        Remaining: db_room.deck_remaining,
                                                                        Used: db_room.deck_history.length,
                                                                        Players: db_room.room_users.length,
                                                                        Games: db_room.room_info.games_played },
                                                                room_info: db_room.room_info,
                                                                used_card: used_card, 
                                                                action_by: room_data.room_users[user_index].username });
          triggers.forEach(trigger => {
            io.sockets.in(room_data._id).emit('game_trigger', trigger);
          });
          io.sockets.in(room_data._id).emit('message_in', room_data.room_users[user_index].username + ' used a card');

          if (db_room.room_users[user_index].cur_deck.length == 0) {
            game.db.updateRoom({ _id: game.db.parseObjectId(db_room._id) }, { $inc: {[`room_users.${user_index}.stats.won`]: 1 } }, function() {
                io.sockets.in(room_data._id).emit('game_trigger', { trigger_name: 'winner', trigger_all: true, trigger_data: db_room.room_users[user_index].username });
            });
          }

          callback();
        });
      });
    });

    socket.on('draw_card', function(data, callback) {
      if (!canExec()) return;
      
      game.drawCard(room_data._id, user_index, function(drawn, drawn_card) {
        db.findRoom({ _id: db.parseObjectId(room_data._id) }, function(db_room) {
          if (drawn != -1) {
            callback(drawn, drawn_card);
            io.sockets.in(room_data._id).emit('message_in', room_data.room_users[user_index].username + ' drew a card');
            io.sockets.in(room_data._id).emit('board_update', { event: 'card_drawn', 
                                                                  stats: { Players: db_room.room_users.length + 1,
                                                                    Remaining: db_room.deck_remaining,
                                                                    Used: db_room.deck_history.length,
                                                                    Players: db_room.room_users.length,
                                                                    Games: db_room.room_info.games_played },
                                                                  room_info: db_room.room_info,
                                                                  action_by: room_data.room_users[user_index].username });
          } else {
            io.sockets.in(room_data._id).emit('message_in', 'Deck is empty!');
            io.sockets.in(room_data._id).emit('board_update', { event: 'deck_empty',
                                                                  stats: { Players: db_room.room_users.length + 1,
                                                                    Remaining: db_room.deck_remaining,
                                                                    Used: db_room.deck_history.length,
                                                                    Players: db_room.room_users.length,
                                                                    Games: db_room.room_info.games_played },
                                                                  room_info: db_room.room_info
                                                                });
          }
        });
      });
    });

    socket.on('choose_color', function(data, callback) {
      if (!canExec()) return;
      
      io.sockets.in(room_data._id).emit('game_trigger', { trigger_name: 'color_chosen', trigger_all: true, trigger_data: data.color });
      callback();
    });

    socket.on('shuffle_cards', function(data, callback) {
      if (!canExec()) return;
      
      game.reShuffleCards(room_data._id, user_index, function() {
        db.findRoom({ _id: db.parseObjectId(room_data._id) }, function(db_room) {
          var players = [];
          db_room.room_users.forEach(player => {
            players.push({ player_name: player.username, cards: player.cur_deck.length, stats: player.stats });
          });
          io.sockets.in(room_data._id).emit('board_update', { event: 'reshuffled',  stats: { Players: db_room.room_users.length + 1,
            Remaining: db_room.deck_remaining,
            Used: db_room.deck_history.length,
            Players: db_room.room_users.length,
            Games: db_room.room_info.games_played },
            room_info: db_room.room_info, players: players });
          });
          io.sockets.in(room_data._id).emit('message_in', 'Cards re-shuffled');
        });
    });

    socket.on('request_deck', function(data, callback) {
      if (!canExec(false)) return;
      
      db.findRoom({ _id: db.parseObjectId(room_data._id) }, function(db_room) {
        var cards = [];
        db_room.room_users[user_index].cur_deck.forEach(card_id => {
          cards.push({ id: card_id, type: game.cards[card_id].type, color: game.cards[card_id].color });
        });
        callback(cards);
      });
    });
    
    socket.on('request_stop', function(data) {
      if (!canExec()) return;
      
      game.stopRequest(room_data._id, user_index, function() {
        io.sockets.in(room_data._id).emit('game_trigger', { trigger_name: 'stop_requested', trigger_all: true, trigger_data: room_data.room_users[user_index].username });
        db.findRoom({ _id: db.parseObjectId(room_data._id) }, function(db_room) {
          io.sockets.in(room_data._id).emit('board_update', { event: 'change_turn', room_info: db_room.room_info });
        });
      });
    });
    
    socket.on('yell_uno', function(data) {
      if (!canExec()) return;
      
      io.sockets.in(room_data._id).emit('game_trigger', { trigger_name: 'uno_yelled', trigger_all: true, trigger_data: room_data.room_users[user_index].username });
    });

    socket.on('withdraw_card', function(data, callback) {
      if (!canExec()) return;
      
      game.withdrawCard(room_data._id, user_index, function(wdrawn_id, wdrawn_card, next_wdrawn = false, username = false) {
        if (wdrawn_id !== -1) {
          callback(wdrawn_id, wdrawn_card);
          db.findRoom({ _id: db.parseObjectId(room_data._id) }, function(db_room) {
            io.sockets.in(room_data._id).emit('board_update', { event: 'card_used', 
                                                                withdrawn: true,
                                                                stats: { Players: db_room.room_users.length + 1,
                                                                        Remaining: db_room.deck_remaining,
                                                                        Used: db_room.deck_history.length,
                                                                        Players: db_room.room_users.length,
                                                                        Games: db_room.room_info.games_played },
                                                                room_info: db_room.room_info,
                                                                used_card: (next_wdrawn !== false ? next_wdrawn : { color: 'inactive', type: ''}), 
                                                                action_by: username });
            io.sockets.in(room_data._id).emit('message_in', username + ' withdrew a card');
          });
        }
      });
    });
    
    socket.on('skip_turn', function(data) {
      if (!canExec()) return;
      
      game.advancePlayer(room_data._id, user_index, function() {
        db.findRoom({ _id: db.parseObjectId(room_data._id) }, function(db_room) {
          io.sockets.in(room_data._id).emit('board_update', { event: 'change_turn', room_info: db_room.room_info });
        });
      });
    });

    socket.on('disconnect', function() {
      console.log('A user disconnected' + (user_index > -1 ? ': ' + room_data.room_users[user_index].username : '.'));
    });

    function canExec(cooldown_check = true, skip_user_check = false) {
      if (cooldown_check) {
        if (cooldown) {
          cooldown = false;
          setTimeout(function() { cooldown = true; }, 100);
          return skip_user_check || user_index > -1;
        } else return false;
      } else return skip_user_check || user_index > -1;
    }
});