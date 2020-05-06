class Rooms {
    constructor (helper_class, salts) {
        this.db = helper_class;
        this.salts = salts;
        this.room_data = {};
        this.user_index = -1;
    }

    // Called on every room join attempt
    roomSetup(client_data, callback, on_success) {
        const self = this;

        this.db.findRoom({ _id: this.db.parseObjectId(client_data.room), 'room_users.token': client_data.token }, function(db_room) {
            if (db_room) {
                self.room_data = db_room;
                self.user_index = db_room.room_users.findIndex(x => x.token == client_data.token);

                const cards = require('../shared/cards.json');
                var deck = [];
                if (db_room.room_users[self.user_index].cur_deck)
                db_room.room_users[self.user_index].cur_deck.forEach(elem => {
                    deck.push({ id: elem, type: cards[elem].type, color: cards[elem].color });
                });
                var last_card = db_room.deck_history.length > 0 ? cards[db_room.deck_history[db_room.deck_history.length - 1]] : -1;

                var players = [];
                db_room.room_users.forEach(player => {
                    players.push({ player_name: player.username, cards: player.cur_deck.length, stats: player.stats });
                });

                callback(false, { room: db_room.room_name, user_data: 
                                    db_room.room_users[self.user_index], 
                                    user_name: db_room.room_users[self.user_index].username,
                                    user_role: db_room.room_users[self.user_index].role,
                                    cur_deck: deck, 
                                    last_used_card: last_card, 
                                    players: players,
                                    stats: {
                                        RoomName: db_room.room_name,
                                        Remaining: db_room.deck_remaining,
                                        Used: db_room.deck_history.length,
                                        Players: db_room.room_users.length,
                                        Games: db_room.room_info.games_played,
                                        Owner: (db_room.room_users.find(x => x.role == 'master')).username
                                    }});
                on_success(db_room);
            } else {
                callback(true, false);
            }
        });
    }

    // Called on every athentication attempt (login page)
    firstAuth(auth_data, callback, on_newRoom, on_newPlayer) {
        const self = this;

        if (auth_data.action == 'joinroom') {
            this.db.findRoom({ room_name: auth_data.room_name }, function(db_room) {
                if (db_room) {
                    if (db_room.room_password == auth_data.room_pw) {
                        const found_user = db_room.room_users.find(x => x.username == auth_data.user_name);
        
                        if (found_user) {
                            if (found_user.password == self.getHash(auth_data.user_pw + self.salts[0])) {
                                callback({ room_id: db_room._id, token: found_user.token }, 'ok', 'Joining room');
                            } else {
                                callback(false, 'err', 'Wrong user password');
                            }
                        } else {
                            const hashpw = self.getHash(auth_data.user_pw + self.salts[0]);
                            const user_token = self.getHash(auth_data.room_name + db_room.room_users.length, 'md5');
                            const user = {
                                username: auth_data.user_name, password: hashpw, token: user_token, role: 'player', cur_deck: [], connected: false, stats: { won: 0 }
                            }

                            self.db.updateRoom({ _id: self.db.parseObjectId(db_room._id) }, {
                                    $push: {
                                        room_users: user
                                    }
                                }, function() {
                                    on_newPlayer(user, db_room);
                                    callback({ room_id: db_room._id, token: user_token }, 'ok', 'User created. Joining room');
                                }
                            );
                        }
                    } else {
                        callback(false, 'err', 'Wrong room password');
                    }
                } else {
                    callback(false, 'err', 'Room does not exist');
                }
            });
        } else if (auth_data.action == 'newroom') {
            this.db.findRoom({ room_name: auth_data.room_name }, function(db_room) {
                if (db_room) {
                    callback(false, 'err', 'Room already exists');
                } else {
                    const hashpw = self.getHash(auth_data.user_pw + self.salts[0]);
                    const user_token = self.getHash(auth_data.room_name + '0', 'md5');

                    self.db.insertRoom({
                        room_name: auth_data.room_name,
                        room_password: auth_data.room_pw,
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
                        on_newRoom(doc.insertedId);
                        callback({ room_id: doc.insertedId, token: user_token }, 'ok', 'Created room');
                    });
                }
            });
        }
    }

    getHash(string, method = 'sha256') {
        const crypto = require('crypto');
        return crypto.createHash(method).update(string).digest('hex');
    }
}

module.exports = Rooms;