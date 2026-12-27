const express = require('express');
const socketio = require('socket.io');
const dbHelper = require('./database_helper.js');
const MDParser = require('./markdown_parser.js');
const roomsHelper = require('./rooms.js');
const gameHelper = require('./game.js');
const Config = require('./config.js');
const constants = new Config().config;
const db = new dbHelper(constants.database);
const rooms = new roomsHelper(db);
const RateLimiter = require('./rate_limiter.js');
// Max 10 login attempts per minute for each IP address
const authLimiter = new RateLimiter(10, 60 * 1000);
const VALID_COLORS = ['red', 'blue', 'yellow', 'green'];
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
// Limit the size of incoming socket payloads (default is 100MB)
const io = socketio(server, { maxHttpBufferSize: 1e5 });

app.set('view engine', 'ejs');
app.set('views', __dirname + '/views');

app.get('/', function(req, res) {
  res.render('template/main_template', { viewname: 'index', options: false, viewport: true });
});
app.get('/join/:invite_code', function(req, res) {
  rooms.findRoomByInvite(req.params.invite_code, function(db_room) {
    var options_return = { room_ok: false };
    if (db_room) {
      // The invite code replaces the room password: the password itself is never sent to the client
      options_return = { room_ok: true, user: db_room.room_name, invite: db_room.invite_code };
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
    info: { viewname: 'md_pages', options: 'src/server/views/start.md', viewport: true },
    rules: { viewname: 'md_pages', options: 'src/server/views/uno_rules.md', viewport: true },
    changelog: { viewname: 'md_pages', options: 'CHANGELOG.md', viewport: true },
    error_404: { viewname: 'md_pages', options: 'src/server/views/404.md', viewport: true }
  };

  if (!pages.hasOwnProperty(req.params.mdfile)) 
    req.params.mdfile = 'error_404';

  fs.readFile(pages[req.params.mdfile].options, function(err, buf) {
    if (err) {
      console.log('Cannot read page:', err.toString());
      pages[req.params.mdfile].options = md.parse('# Page not available');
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

    // Registers a socket event handler that never crashes the server on malformed input
    // and always receives a callable callback
    function on(event, handler) {
      socket.on(event, function(data, callback) {
        try {
          handler(data, typeof callback === 'function' ? callback : function() {});
        } catch (e) {
          console.log(`Error handling event "${event}":`, e);
        }
      });
    }

    function clientAddress() {
      if (process.env.TRUST_PROXY) {
        const forwarded = socket.handshake.headers['x-forwarded-for'];
        if (typeof forwarded === 'string' && forwarded.length > 0) return forwarded.split(',')[0].trim();
      }
      return socket.handshake.address;
    }
    
    on('room', function(client_data, callback) {
      rooms.roomSetup(client_data, callback, function(room, index) {
        socket.join(room._id);
        room_data = room;
        user_index = index;
        io.sockets.in(room._id).emit('message_in', room_data.room_users[user_index].username + ' joined the room');
      });
    });

    on('check_auth', function(auth_data, callback) {
      if (!authLimiter.hit(clientAddress())) {
        callback(false, 'err', 'Too many attempts, please wait a minute and try again');
        return;
      }
      rooms.firstAuth(auth_data, callback, function(new_room) {
        // Reset room on room creation
        game.resetBoard(new_room.insertedId, function() { console.log('Room created: ' + new_room.insertedId); });
      }, function(player, room) {
        io.sockets.in(room._id).emit('board_update', { event: 'player_join', 
                                                      player: { player_name: player.username, stats: player.stats },
                                                      stats: { Players: room.room_users.length + 1 } });
      });
    });

    on('message_out', function(msg) {
      if (!canExec()) return;
      // The sender is the user authenticated on this socket, not whatever the client claims in msg.auth
      if (!msg || typeof msg.msg !== 'string' || msg.msg.length == 0 || msg.msg.length > 50) return;

      io.sockets.in(room_data._id).emit('message_in', room_data.room_users[user_index].username + ': ' + msg.msg);
    });

    on('reset_board', function(data) {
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

    on('use_card', function(data, callback) {
      if (!canExec()) return;

      if (!data) return;
      const card_id = parseInt(data.used_card_id, 10);
      if (!Number.isInteger(card_id) || card_id < 0 || card_id >= game.cards.length) return;

      game.useCard(room_data._id, user_index, card_id, function(card_id, used_card, triggers) {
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

    on('draw_card', function(data, callback) {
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

    on('choose_color', function(data, callback) {
      if (!canExec()) return;
      if (!data || VALID_COLORS.indexOf(data.color) === -1) return;
      
      io.sockets.in(room_data._id).emit('game_trigger', { trigger_name: 'color_chosen', trigger_all: true, trigger_data: data.color });
      callback();
    });

    on('shuffle_cards', function(data, callback) {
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

    on('request_deck', function(data, callback) {
      if (!canExec(false)) return;
      
      db.findRoom({ _id: db.parseObjectId(room_data._id) }, function(db_room) {
        var cards = [];
        db_room.room_users[user_index].cur_deck.forEach(card_id => {
          cards.push({ id: card_id, type: game.cards[card_id].type, color: game.cards[card_id].color });
        });
        callback(cards);
      });
    });
    
    on('request_stop', function(data) {
      if (!canExec()) return;
      
      game.stopRequest(room_data._id, user_index, function() {
        io.sockets.in(room_data._id).emit('game_trigger', { trigger_name: 'stop_requested', trigger_all: true, trigger_data: room_data.room_users[user_index].username });
        db.findRoom({ _id: db.parseObjectId(room_data._id) }, function(db_room) {
          io.sockets.in(room_data._id).emit('board_update', { event: 'change_turn', room_info: db_room.room_info });
        });
      });
    });
    
    on('yell_uno', function(data) {
      if (!canExec()) return;
      
      io.sockets.in(room_data._id).emit('game_trigger', { trigger_name: 'uno_yelled', trigger_all: true, trigger_data: room_data.room_users[user_index].username });
    });

    on('withdraw_card', function(data, callback) {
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
    
    on('skip_turn', function(data) {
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