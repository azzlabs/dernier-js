const crypto = require('crypto');
const cards = require('../shared/cards.json');

const TOKEN_REGEX = /^[a-f0-9]{64}$/;
const INVITE_REGEX = /^[a-f0-9]{32}$/;
const SCRYPT_KEYLEN = 32;

class Rooms {
    constructor (helper_class) {
        this.db = helper_class;
    }

    // Called on every room join attempt
    // on_success receives (db_room, user_index): no per-connection state is kept on this shared instance
    roomSetup(client_data, callback, on_success) {
        if (!client_data || typeof client_data.room !== 'string' || typeof client_data.token !== 'string' ||
            !TOKEN_REGEX.test(client_data.token)) {
            callback(true, false);
            return;
        }
        const room_id = this.db.parseObjectId(client_data.room);
        if (!room_id) {
            callback(true, false);
            return;
        }

        this.db.findRoom({ _id: room_id, 'room_users.token': client_data.token }, function(db_room) {
            if (!db_room) {
                callback(true, false);
                return;
            }
            const user_index = db_room.room_users.findIndex(x => x.token === client_data.token);
            if (user_index < 0) {
                callback(true, false);
                return;
            }

            const user = db_room.room_users[user_index];
            var deck = [];
            (user.cur_deck || []).forEach(elem => {
                deck.push({ id: elem, type: cards[elem].type, color: cards[elem].color });
            });
            const history = db_room.deck_history || [];
            var last_card = history.length > 0 ? cards[history[history.length - 1]] : -1;

            var players = [];
            db_room.room_users.forEach(player => {
                players.push({ player_name: player.username, cards: (player.cur_deck || []).length, stats: player.stats });
            });
            const owner = db_room.room_users.find(x => x.role == 'master');

            callback(false, { room: db_room.room_name,
                                user_name: user.username,
                                user_role: user.role,
                                invite_code: db_room.invite_code,
                                cur_deck: deck,
                                room_info: db_room.room_info,
                                last_used_card: last_card,
                                players: players,
                                stats: {
                                    RoomName: db_room.room_name,
                                    Remaining: db_room.deck_remaining,
                                    Used: history.length,
                                    Players: db_room.room_users.length,
                                    Games: db_room.room_info.games_played,
                                    Owner: owner ? owner.username : ''
                                }});
            on_success(db_room, user_index);
        });
    }

    findRoomByInvite(invite_code, callback) {
        if (typeof invite_code !== 'string' || !INVITE_REGEX.test(invite_code)) {
            callback(null);
            return;
        }
        this.db.findRoom({ invite_code: invite_code }, callback);
    }

    // Called on every athentication attempt (login page)
    firstAuth(auth_data, callback, on_newRoom, on_newPlayer) {
        const self = this;

        if (!auth_data || typeof auth_data !== 'object') {
            callback(false, 'err', 'Invalid request');
            return;
        }

        // Controlli input
        if (!this.testInput(auth_data.room_name, true)) {
            callback(false, 'err', `The room name must be longer than 3 characters and shorter (or equal) than 20 chars.<br>
                It also can contain only uppercase or lowecase letters, numbers or the symbols "-" or "_"`);
            return;
        }
        if (!this.testInput(auth_data.user_name, true)) {
            callback(false, 'err', `The user name must be longer than 3 characters and shorter (or equal) than 20 chars.<br>
                It also can contain only uppercase or lowecase letters, numbers or the symbols "-" or "_"`);
            return;
        }
        if (!this.testInput(auth_data.user_pw)) {
            callback(false, 'err', `The user password must be longer than 3 characters and shorter (or equal) than 20 chars.`);
            return;
        }
        const has_invite = typeof auth_data.invite_code === 'string' && auth_data.invite_code.length > 0;
        if (!(auth_data.action == 'joinroom' && has_invite) && !this.testInput(auth_data.room_pw)) {
            callback(false, 'err', `The room password must be longer than 3 characters and shorter (or equal) than 20 chars.`);
            return;
        }

        if (auth_data.action == 'joinroom') {
            this.db.findRoom({ room_name: auth_data.room_name }, function(db_room) {
                if (!db_room) {
                    callback(false, 'err', 'Room does not exist');
                    return;
                }

                self.checkRoomAccess(db_room, auth_data, function(room_ok) {
                    if (!room_ok) {
                        callback(false, 'err', has_invite ? 'Invalid invite link' : 'Wrong room password');
                        return;
                    }

                    const found_user = db_room.room_users.find(x => x.username === auth_data.user_name);

                    if (found_user) {
                        self.verifyPassword(auth_data.user_pw, found_user.password, function(pw_ok) {
                            if (pw_ok) {
                                callback({ room_id: db_room._id, token: found_user.token }, 'ok', 'Joining room');
                            } else {
                                callback(false, 'err', 'Wrong user password');
                            }
                        });
                    } else {
                        self.hashPassword(auth_data.user_pw, function(err, hashpw) {
                            if (err) {
                                callback(false, 'err', 'Internal error');
                                return;
                            }
                            const user_token = self.randomToken();
                            const user = {
                                username: auth_data.user_name, password: hashpw, token: user_token, role: 'player', cur_deck: [], connected: false, stats: { won: 0 }
                            }

                            self.db.updateRoom({ _id: db_room._id }, {
                                    $push: { room_users: user }
                                }, function() {
                                    on_newPlayer(user, db_room);
                                    callback({ room_id: db_room._id, token: user_token, new_player: true }, 'ok', 'User created. Joining room');
                                }
                            );
                        });
                    }
                });
            });
        } else if (auth_data.action == 'newroom') {
            this.db.findRoom({ room_name: auth_data.room_name }, function(db_room) {
                if (db_room) {
                    callback(false, 'err', 'Room already exists');
                    return;
                }

                self.hashPassword(auth_data.user_pw, function(err, hashpw) {
                    if (err) { callback(false, 'err', 'Internal error'); return; }

                    self.hashPassword(auth_data.room_pw, function(err, room_hash) {
                        if (err) { callback(false, 'err', 'Internal error'); return; }

                        const user_token = self.randomToken();

                        self.db.insertRoom({
                            room_name: auth_data.room_name,
                            room_password_hash: room_hash,
                            invite_code: self.randomToken(16),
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
                            if (!doc) {
                                callback(false, 'err', 'Cannot create room');
                                return;
                            }
                            on_newRoom(doc);
                            callback({ room_id: doc.insertedId, token: user_token }, 'ok', 'Created room');
                        });
                    });
                });
            });
        } else {
            callback(false, 'err', 'Invalid action');
        }
    }

    // Grants access with either the invite code or the room password
    checkRoomAccess(db_room, auth_data, callback) {
        if (typeof auth_data.invite_code === 'string' && auth_data.invite_code.length > 0) {
            callback(this.safeEqual(auth_data.invite_code, db_room.invite_code));
        } else {
            this.verifyPassword(auth_data.room_pw, db_room.room_password_hash, callback);
        }
    }

    hashPassword(password, callback) {
        const salt = crypto.randomBytes(16);
        crypto.scrypt(password, salt, SCRYPT_KEYLEN, function(err, key) {
            if (err) callback(err);
            else callback(null, `scrypt$${salt.toString('hex')}$${key.toString('hex')}`);
        });
    }

    verifyPassword(password, stored, callback) {
        if (typeof password !== 'string' || typeof stored !== 'string') {
            callback(false);
            return;
        }

        const parts = stored.split('$');
        if (parts.length !== 3 || parts[0] !== 'scrypt') {
            callback(false);
            return;
        }
        const expected = Buffer.from(parts[2], 'hex');
        crypto.scrypt(password, Buffer.from(parts[1], 'hex'), expected.length, function(err, key) {
            callback(!err && key.length === expected.length && crypto.timingSafeEqual(key, expected));
        });
    }

    safeEqual(a, b) {
        if (typeof a !== 'string' || typeof b !== 'string') return false;
        const buf_a = Buffer.from(a);
        const buf_b = Buffer.from(b);
        return buf_a.length === buf_b.length && crypto.timingSafeEqual(buf_a, buf_b);
    }

    randomToken(bytes = 32) {
        return crypto.randomBytes(bytes).toString('hex');
    }

    testInput(string, test_regex = false) {
        if (typeof string !== 'string') return false;
        if (string.length < 3 || string.length > 20) return false;
        if (test_regex) {
            return /^[A-Za-z0-9_-]+$/.test(string);
        } else return true;
    }
}

module.exports = Rooms;
