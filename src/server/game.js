class Game {
    constructor (helper_class) {
        this.db = helper_class;
        this.cards = require('../shared/cards.json');
    }

    drawCard(room_id, user_index, callback) {
        const self = this;

        this.db.findRoom({ _id: self.db.parseObjectId(room_id) }, function(db_room) {
            if (!db_room || !db_room.room_users[user_index]) return;
            if (db_room.deck_remaining > 0) {
                var drawn = db_room.deck_status.splice(Math.floor(Math.random() * db_room.deck_remaining), 1)[0];
                db_room.deck_status.push(drawn);
                db_room.deck_remaining--;
    
                self.db.updateRoom({ _id: self.db.parseObjectId(room_id) }, { 
                    $set: { 
                        deck_status: db_room.deck_status, 
                        deck_remaining: db_room.deck_remaining
                    }, 
                    $push: {[`room_users.${user_index}.cur_deck`]: drawn } // This hurts. A LOT
                }, function() {
                    callback(drawn, self.cards[drawn]);
                });
            } else {
                callback(-1, false);
            }
        });
    }

    withdrawCard(room_id, user_index, callback) {
        const self = this;

        this.db.findRoom({ _id: self.db.parseObjectId(room_id) }, function(db_room) {
            if (!db_room || !db_room.room_users[user_index]) return;
            if (db_room.deck_history.length > 0) {
                const withdrawn = db_room.deck_history.pop();
                var next_drawn = -1;
                if (db_room.deck_history.length > 0) 
                    next_drawn = db_room.deck_history.pop();

                self.db.updateRoom({ _id: self.db.parseObjectId(room_id) }, { 
                    $pop: { deck_history: 1 }, 
                    $push: {[`room_users.${user_index}.cur_deck`]: withdrawn } // This hurts. A LOT
                }, function() {
                    callback(withdrawn, self.cards[withdrawn], self.cards[next_drawn], db_room.room_users[user_index].username);
                });
            } else {
                callback(-1);
            }
        });
    }

    useCard(room_id, user_index, card_id, callback) {
        const self = this;

        this.db.findRoom({ _id: self.db.parseObjectId(room_id) }, function(db_room) { 
            if (!db_room || !db_room.room_users[user_index]) return;
            const found_card = db_room.room_users[user_index].cur_deck.find(x => x === card_id);

            if (found_card !== undefined) {
                var triggers = [];
                var next_player = db_room.room_info.cur_player.pos;

                switch (self.cards[found_card].trigger) { 
                    case 'stop_next':
                        next_player = self.getNextPlayer(db_room, true);
                        triggers.push({ trigger_name: 'stopped', trigger_to: db_room.room_users[self.getNextPlayer(db_room)].username });
                        break;
                    case 'invert_direction':
                        db_room.room_info.invert_direction = !db_room.room_info.invert_direction;
                        triggers.push({ trigger_name: 'invert_direction', trigger_all: true });
                        next_player = self.getNextPlayer(db_room);
                        break;
                    case 'draw_2':
                        next_player = self.getNextPlayer(db_room, true);
                        triggers.push({ trigger_name: 'force_draw', trigger_data: 2, trigger_all: false, trigger_to: db_room.room_users[self.getNextPlayer(db_room)].username });
                        break;
                    case 'choose_color':
                        next_player = self.getNextPlayer(db_room);
                        triggers.push({ trigger_name: 'choose_color', trigger_all: false, trigger_to: db_room.room_users[db_room.room_info.cur_player.pos].username });
                        break;
                    case 'draw_4':
                        next_player = self.getNextPlayer(db_room, true);
                        triggers.push({ trigger_name: 'choose_color', trigger_all: false, trigger_to: db_room.room_users[db_room.room_info.cur_player.pos].username });
                        triggers.push({ trigger_name: 'force_draw', trigger_data: 4, trigger_all: false, trigger_to: db_room.room_users[self.getNextPlayer(db_room)].username });
                        break;
                    default:
                        next_player = self.getNextPlayer(db_room);
                }

                self.db.updateRoom({ _id: self.db.parseObjectId(room_id) }, 
                    { $pull: {[`room_users.${user_index}.cur_deck`]: found_card }, 
                      $push: { deck_history: found_card },
                      $set: { 
                          'room_info.cur_player': { pos: next_player, name: db_room.room_users[next_player].username }, 
                          'room_info.invert_direction': db_room.room_info.invert_direction } }, function() {
                        callback(found_card, self.cards[found_card], triggers);
                    });
            } else {
                console.log('Called a card that doesn\'t exist');
            }
        });
    }

    resetBoard(room_id, callback) {
        const self = this;

        this.db.findRoom({ _id: this.db.parseObjectId(room_id) }, function(old_room) {
            if (!old_room || !old_room.room_users || old_room.room_users.length == 0) return;
            var deck = [];
            var deck_len = self.cards.length;
            for (var i = 0; i < self.cards.length; i++) deck[i] = i;

            for (var i = 0; i < old_room.room_users.length; i++) {
                old_room.room_users[i].cur_deck = [];
                // Give 8 cards to each player on room reset
                deck_len -= 8;
                for (var j = 0; j < 8; j++) {
                    const drawn = deck.splice(Math.floor(Math.random() * deck_len), 1)[0];
                    deck.push(drawn);
                    old_room.room_users[i].cur_deck.push(drawn);
                }
            }

            const first_drawn = deck[Math.floor(Math.random() * deck.length)];

            self.db.updateRoom({ _id: self.db.parseObjectId(room_id) }, { $set: { 
                deck_status: deck, 
                deck_remaining: deck_len,
                deck_history: [first_drawn],
                room_users: old_room.room_users,
                'room_info.invert_direction': false,
                'room_info.cur_player':  { pos: 0, name: old_room.room_users[0].username },
            }, $inc: { 'room_info.games_played': 1 } }, callback);
        });
    }

    getNextPlayer(db_room, skip_next = false) {
        if (db_room.room_users.length == 1) return 0;
        const n_players = db_room.room_users.length;
        const next = db_room.room_info.cur_player.pos + ((db_room.room_info.invert_direction ? '-1' : '1') * (skip_next ? '2' : '1'));

        if (next < 0) {
            return next + n_players;
        } else if (next >= n_players) {
            return next - n_players;
        } else {
            return next;
        }
    }

    reShuffleCards(room_id, user_index, callback) {
        const self = this;

        this.db.findRoom({ _id: self.db.parseObjectId(room_id) }, function(db_room) { 
            if (!db_room || !db_room.room_users[user_index]) return;
            if (db_room.room_users[user_index].role != 'master') return;

            var new_deck = [];
            for (var i = 0; i < self.cards.length; i++) new_deck[i] = i;
            db_room.deck_remaining = self.cards.length;

            for (var i = 0; i < db_room.room_users.length; i++) {
                for (var j = 0; j < db_room.room_users[i].cur_deck.length; j++) {
                    //console.log(new_deck.splice(new_deck.findIndex(x => x == db_room.room_users[i].cur_deck[j]), 1));
                    const drawn = new_deck.splice(new_deck.findIndex(x => x == db_room.room_users[i].cur_deck[j]), 1)[0];
                    new_deck.push(drawn);
                    db_room.deck_remaining--;
                }
            }

            self.db.updateRoom({ _id: self.db.parseObjectId(room_id) }, 
                { $set: { deck_status: new_deck, deck_remaining: db_room.deck_remaining } }, callback
            );
        });
    }

    advancePlayer(room_id, user_index, callback) {
        const self = this;
        this.db.findRoom({ _id: self.db.parseObjectId(room_id) }, function(db_room) { 
            if (!db_room || !db_room.room_users[user_index]) return;
            if (db_room.room_users[user_index].role != 'master' && db_room.room_info.cur_player.pos != user_index) return;

            const next_player = self.getNextPlayer(db_room);
            self.db.updateRoom({ _id: self.db.parseObjectId(room_id) }, 
                { $set: { 'room_info.cur_player': { pos: next_player, name: db_room.room_users[next_player].username } } }, callback
            );
        });
    }

    stopRequest(room_id, user_index, callback) {
        const self = this;
        this.db.findRoom({ _id: self.db.parseObjectId(room_id) }, function(db_room) { 
            if (!db_room || !db_room.room_users[user_index]) return;
            self.db.updateRoom({ _id: self.db.parseObjectId(room_id) }, 
                { $set: { 'room_info.cur_player': { pos: user_index, name: db_room.room_users[user_index].username } } }, callback
            );
        });
    }
}

module.exports = Game;