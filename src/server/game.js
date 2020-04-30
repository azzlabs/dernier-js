class Game {
    constructor (helper_class) {
        this.db = helper_class;
        this.cards = require('../shared/cards.json');
    }

    drawCard(room_id, user_index, callback) {
        const self = this;

        this.db.findRoom({ _id: self.db.parseObjectId(room_id) }, function(db_room) {
            if (db_room.deck_remaining > 0) {
                var drawn = db_room.deck_status.splice(Math.floor(Math.random() * db_room.deck_remaining), 1)[0];
                db_room.deck_status.push(drawn);
                db_room.deck_remaining--;
    
                self.db.updateRoom({ _id: self.db.parseObjectId(room_id) }, { $set: { 
                    deck_status: db_room.deck_status, 
                    deck_remaining: db_room.deck_remaining
                }, $push: {[`room_users.${user_index}.cur_deck`]: drawn } // This hurts. A LOT
                }, function() {
                    callback(drawn, self.cards[drawn]);
                });
            } else {
                callback(-1, false);
            }
        });
    }

    useCard(room_id, user_index, card_id, callback) {
        const self = this;

        this.db.findRoom({ _id: self.db.parseObjectId(room_id) }, function(db_room) { 
            const found_card = db_room.room_users[user_index].cur_deck.find(x => x == card_id);

            if (found_card !== undefined) {
                self.db.updateRoom({ _id: self.db.parseObjectId(room_id) }, 
                { $pull: {[`room_users.${user_index}.cur_deck`]: found_card }, $push: { deck_history: found_card } }, function() {
                    callback(found_card, self.cards[found_card]);
                });
            } else {
                console.log('Called a card that doesn\'t exist');
            }
        });
    }

    resetBoard(room_id, user_name, callback) {
        var deck = [];
        for (var i = 0; i < this.cards.length; i++) deck[i] = i;
        this.db.updateRoom({ _id: this.db.parseObjectId(room_id) }, { $set: { 
            deck_status: deck, 
            deck_remaining: deck.length,
            deck_history: [],
            'room_users.$[].cur_deck': [],
            'room_info.invert_direction': false,
            'room_info.cur_player':  { pos: 0, name: user_name },
        }, $inc: { 'room_info.games_played': 1 } }, callback);
    }
}

module.exports = Game;