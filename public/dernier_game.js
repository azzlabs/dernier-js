const auth_data = { room: sessionStorage.getItem('room'), token: sessionStorage.getItem('token') };
const socket = io.connect({ transports: ['websocket'] });
var cur_user_name = null;
var cur_user_role = null;
var invite_code = null;
var turn_timer = null;
var cur_volume = 0.3;
socket.on('reconnect_attempt', () => { socket.io.opts.transports = ['polling', 'websocket']; });
/* socket.on('connect', function() { }); */

socket.emit('room', auth_data, function(err, data) {
    if (err) {
        pageLog('Cannot join room');
        setTimeout(function() { $(location).attr('href', '/'); }, 2000);
    } else {
        pageLog('Joined room ' + data.room);
        cur_user_name = data.user_name;
        cur_user_role = data.user_role;
        invite_code = data.invite_code;
        if (cur_user_role == 'master') {
            $('#btnShuffle').parent().show();
            $('#btnReset').parent().show();
        }
        if (data.stats.Remaining > 0) {
            $('#btnDraw').attr('class', 'card');
        }
        if (data.last_used_card != -1) {
            $('#last_card').html(genCard(data.last_used_card.color, data.last_used_card.type, '-1', '', 'Withdraw card'));
        }
        for (var key in data.stats) {
            $('#txtStats' + key).html(data.stats[key]);
        }
        data.cur_deck.forEach(function(s) {
            addCard(s.color, s.type, s.id);
        });
        data.players.forEach(function(p) {
            var cards = '';
            for (var i = 0; i < p.cards; i++) cards += '<div class="mini-card"></div>';
            $('#playersStats').append(`<tr>
                <td class="infos">
                    <div class="name" id="player_${p.player_name}" title="Player name">${p.player_name}</div>
                    <div class="stats" title="Player victories">${p.stats.won} won</div>
                </td>
                <td class="mini-cards" id="${p.player_name}_cardList" title="Player cards count">${cards}</td>
            </tr>`);
        });
        if (data.room_info.invert_direction) 
            $('#playersStats > tbody').children().each(function(i, li) { $('#playersStats > tbody').prepend(li); });
        $('#player_' + data.room_info.cur_player.name).addClass('active');
        if (data.room_info.cur_player.name != cur_user_name) {
            $('#card_row').addClass('disabled');
            $('#btnDraw').addClass('disabled');
        }
        if (sessionStorage.getItem('new_player')) {
            // Give the player 8 cards if it's the first time joining the room
            sessionStorage.removeItem('new_player');
            for (var i = 0; i < 8; i++) {
                setTimeout(function () {
                    socket.emit('draw_card', { auth: auth_data }, function(drawn, drawn_card) {
                        addCard(drawn_card.color, drawn_card.type, drawn);
                    });
                }, 300 * i);
            }
        }
    }
});

socket.on('message_in', function(data) {
    pageLog(data);
});
socket.on('board_update', function(data) {
    switch (data.event) {
        case 'card_used':
            $('#last_card').html(genCard(data.used_card.color, data.used_card.type, '-1', '', 'Withdraw card'));
            $('#last_card > .card').animate({ deg: Math.floor(Math.random() * 6) - 3 }, {
                duration: 200, step: function(now) { $(this).css({ transform: 'rotate(' + now + 'deg)' }); }
            });
            if (data.withdrawn == true)
                $('#' + data.action_by + '_cardList').append('<div class="mini-card"></div>');
            else
                $('#' + data.action_by + '_cardList > .mini-card:last-child').remove();
            if (data.room_info.cur_player.name == cur_user_name) {
                showAlert('Your turn!');
                woosh1_sound.play();
                setTurnTimer();

                $('#card_row').removeClass('disabled');
                $('#btnDraw').removeClass('disabled');
            } else {
                $('#card_row').addClass('disabled');
                $('#btnDraw').addClass('disabled');
            }
            break;
        case 'card_drawn':
            $('#' + data.action_by + '_cardList').append('<div class="mini-card"></div>');
            break;
        case 'player_join':
            $('#playersStats').append(`<tr>
                <td class="infos">
                    <div class="name" id="player_${data.player.player_name}">${data.player.player_name}</div>
                    <div class="stats">${data.player.stats.won} won</div>
                </td>
                <td class="mini-cards" id="${data.player.player_name}_cardList"></td>
            </tr>`);
            break;
        case 'reset_room':
            $('#last_card').html(genCard(data.last_used_card.color, data.last_used_card.type, '-1', '', 'Withdraw card'));
            $('#btnDraw').attr('class', 'card');
            $('#card_deck').html('');
            $('#playersStats').html('');
            data.players.forEach(function(p) {
                var cards = '';
                for (var i = 0; i < p.cards; i++) cards += '<div class="mini-card"></div>';
                $('#playersStats').append(`<tr>
                    <td class="infos">
                        <div class="name" id="player_${p.player_name}">${p.player_name}</div>
                        <div class="stats">${p.stats.won} won</div>
                    </td>
                    <td class="mini-cards" id="${p.player_name}_cardList">${cards}</td>
                </tr>`);
            });
            $('#player_' + data.room_info.cur_player.name).addClass('active');
            socket.emit('request_deck', { auth: auth_data }, function(cur_deck) {
                cur_deck.forEach(function(s) {
                    addCard(s.color, s.type, s.id);
                });
            });
            if (cur_user_name != data.room_info.cur_player.name) {
                $('#card_row').addClass('disabled');
                $('#btnDraw').addClass('disabled');
            } else {
                $('#card_row').removeClass('disabled');
                $('#btnDraw').removeClass('disabled');
            }
            clearTimeout(turn_timer);
            showAlert('A new game has started!');
            break;
        case 'deck_empty':
            $('#btnDraw').attr('class', 'card inactive');
            break;
        case 'change_turn':
            if (data.room_info.cur_player.name == cur_user_name) {
                showAlert('Your turn!');
                woosh1_sound.play();
                setTurnTimer();

                $('#card_row').removeClass('disabled');
                $('#btnDraw').removeClass('disabled');
            } else {
                $('#card_row').addClass('disabled');
                $('#btnDraw').addClass('disabled');
            }
            break;
        case 'reshuffled':
            showAlert('Cards re-shuffled!');
            $('#btnDraw').attr('class', 'card');
            break;
    }
    for (var key in data.stats) {
        $('#txtStats' + key).html(data.stats[key]);
    }
    $('#playersStats .name').removeClass('active');
    $('#player_' + data.room_info.cur_player.name).addClass('active');
});

socket.on('game_trigger', function(data) {
    if (!data.trigger_all && data.trigger_to != cur_user_name) return;
    console.log(data);
    switch (data.trigger_name) {
        case 'invert_direction':
            $('#playersStats > tbody').children().each(function(i, li) { $('#playersStats > tbody').prepend(li); });
            showAlert('Reverse!');
            break;
        case 'force_draw':
            for (var i = 0; i < data.trigger_data; i++) {
                setTimeout(function () {
                    socket.emit('draw_card', { auth: auth_data }, function(drawn, drawn_card) {
                        addCard(drawn_card.color, drawn_card.type, drawn);
                    });
                }, 500 * i);
            }
            showAlert('You drew ' + escapeHtml(data.trigger_data) + ' cards and skipped a turn!');
            break;
        case 'stopped':
            pageLog('STOPPED');
            showPanel('#stop_panel', 3000);
            stop_sound.play();
            break;
        case 'choose_color':
            pageLog('Choose a color');
            showPanel('#choosecolor_panel');
            break;
        case 'color_chosen':
            const color = escapeHtml(data.trigger_data);
            pageLog('The color ' + data.trigger_data + ' has been chosen');
            showAlert('The color <span class="text-' + color + '">' + color + '</span> has been chosen');
            break;
        case 'uno_yelled':
            pageLog(data.trigger_data + ' yelled UNO!');
            showAlert(escapeHtml(data.trigger_data) + ': UNO!');
            break;
        case 'stop_requested':
            pageLog(data.trigger_data + ': stop');
            showAlert(escapeHtml(data.trigger_data) + ' yelled STOP!');
            break;
        case 'winner':
            $('#card_row').addClass('disabled');
            $('#btnDraw').addClass('disabled');
            pageLog(data.trigger_data + ' won the game!');
            showAlert(escapeHtml(data.trigger_data) + ': won!');
            break;
    }
});

socket.on('diconnect', function(data) {
    pageLog('Disconnected');
    socket.emit('user_left', myname);
});

socket.on('reconnect_error', (timeout) => {
    pageLog('Connection lost - Please reload the page (F5)');
    socket.close();
});

$(document).ready(function() {
    $('#btnSend').click(function() {
        socket.emit('message_out', { msg: $('#message').val(), auth: auth_data });
    });

    $('#btnReset').click(function() {
        socket.emit('reset_board', { auth: auth_data });
    });

    $('#btnStop').click(function() {
        socket.emit('request_stop', { auth: auth_data });
    });

    $('#btnUno').click(function() {
        socket.emit('yell_uno', { auth: auth_data });
    });

    $('#btnSkip').click(function() {
        socket.emit('skip_turn', { auth: auth_data });
        clearTimeout(turn_timer);
    });

    $('#btnShuffle').click(function() {
        socket.emit('shuffle_cards', { auth: auth_data });
    });

    $('#changeVolume').click(function() {
        if (cur_volume > 0.5) { $(this).html('&#xe903;'); cur_volume = 0; }
        else if (cur_volume > 0.2) { $(this).html('&#xe905;'); cur_volume = 0.8; }
        else if (cur_volume > -1) { $(this).html('&#xe904;'); cur_volume = 0.3; }
        console.log(cur_volume);
    });

    $('#last_card').click(function() {
        socket.emit('withdraw_card', { auth: auth_data }, function(withdrawn, drawn_card) {
            if (withdrawn != -1) {
                addCard(drawn_card.color, drawn_card.type, withdrawn);
                woosh2_sound.play();
            }
        });
    });

    $('#btnLogout').click(function() {
        sessionStorage.clear();
        pageLog('Logging out...');
        setTimeout(function() { $(location).attr('href', '/'); }, 500);
    });

    $('#btnDraw').click(function() {
        if ($(this).hasClass('disabled')) {
            pageLog('Not your turn!');
            stop_sound.play();
            return;
        }
        socket.emit('draw_card', { auth: auth_data }, function(drawn, drawn_card) {
            addCard(drawn_card.color, drawn_card.type, drawn);
            woosh2_sound.play();
        });
    });

    $('.btnChoose').click(function() {
        const color = $(this).data('color');
        socket.emit('choose_color', { auth: auth_data, color: color }, function() {
            $('#choosecolor_panel').fadeOut();
            pageLog('You choose ' + color);
        });
    });

    $('#icoLink').click(function() {
        const link = window.location.origin + '/join/' + encodeURIComponent(invite_code || '');
        $('#sharelink_panel').fadeIn();
        $('#txtShareLink').val(link);
        pageLog(link);
    });

    $('#btnShareLink').click(function() {
        /* Select the text field */
        $('#txtShareLink').select();
        /* Copy the text inside the text field */
        document.execCommand('copy');
        $('#sharelink_panel').fadeOut();
    });

    $('#chatForm').submit(function(e) {
        e.preventDefault();
        socket.emit('message_out', { auth: auth_data, msg: $('#chatBox').val() });
        $('#chatBox').val('');
        return false;
    });

    if (mobileCheck()) {
        console.log('Oh, you\'re on mobile!');
        $('#fullscreenAlert').fadeIn();
        $('body').addClass('smartphone');
    }

    $('#fullscreenAlert').click(function() {
        toggleFullscreen(); 
    });

    if (document.addEventListener) {
        document.addEventListener('fullscreenchange', exitHandler, false);
        document.addEventListener('mozfullscreenchange', exitHandler, false);
        document.addEventListener('MSFullscreenChange', exitHandler, false);
        document.addEventListener('webkitfullscreenchange', exitHandler, false);
    }
});

// Messages are always rendered as plain text (they can contain user input)
function pageLog(string) {
    if ($('#txtMessage').html().split('\n').length > 12)
        $('#txtMessage').html($('#txtMessage').html().replace(/^.*\n/g,""));
    $('#txtMessage').append(document.createTextNode(String(string) + "\n"));
}

function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, function(c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
}

function genCard(color, type, id, card_class = 'selectable', tooltip = 'Use card') {
    var mark_c = type;
    var mark_t = type;
    switch (type) {
        case 'wild': mark_t = '<img src="/public/wild_backdrop.png">'; mark_c = ''; break;
        case 'wild4': mark_t = '&#xe901;'; mark_c = '<img src="/public/wild_plus4.png">'; break;
        case '&#x62;': mark_t = '&#xe902;'; break;
    }

    return `<div class="card ${color} ${card_class}" data-cardid="${id}" title="${tooltip}">
    <div class="white-mark top">${mark_t}</div>
        <div class="inner ${type}">
            <div class="mark">${mark_c}</div>
        </div>
        <div class="white-mark bottom">${mark_t}</div>
    </div>`;
}

function addCard(color, type, id) {
    $('#card_deck').append(genCard(color, type, id));

    $('.card.selectable').unbind();
    $('.card.selectable').click(function() {
        if ($(this).parent().parent().hasClass('disabled')) {
            pageLog('Not your turn!');
            stop_sound.play();
            return;
        }

        const elem = this;
        socket.emit('use_card', { auth: auth_data, used_card_id: $(this).attr('data-cardid') }, function() {
            clearTimeout(turn_timer);
            woosh2_sound.play();
            $(elem).animate({ bottom: 60, speed: 100 }, { easing: 'swing', start: function() { 
                    $(elem).fadeOut(200, function() { $(elem).remove(); });
                } 
            });
        });
    });
}

function showPanel(panel_id, timeout = false) {
    $(panel_id).fadeIn(100, function() { 
        $(panel_id).animate({ zoom: 1.1, speed: 200 }, { easing: 'swing', done: function() { 
                $(panel_id).animate({ zoom: 1, speed: 100 }, { easing: 'swing' });
            } 
        });
    });
    if (timeout !== false) setTimeout(function() { $(panel_id).fadeOut(200) }, timeout);
}
function showAlert(alert_text, panel_id = '#alert_panel', timeout = 2000) {
    $(panel_id + ' > h1').html(alert_text);
    showPanel(panel_id, timeout);
}

function setTurnTimer(ssAlert = 50, ssSkip = 10) {
    clearTimeout(turn_timer);
    turn_timer = setTimeout(function() { 
        showAlert(ssSkip + ' seconds left to use a card!');
        turn_timer = setTimeout(function() { 
            showAlert('Time\'s up!');
            $('#btnSkip').trigger('click');
        }, ssSkip * 1000);
    }, ssAlert * 1000);
}

function mobileCheck() {
    let check = false;
    (function(a){if(/(android|bb\d+|meego).+mobile|avantgo|bada\/|blackberry|blazer|compal|elaine|fennec|hiptop|iemobile|ip(hone|od)|iris|kindle|lge |maemo|midp|mmp|mobile.+firefox|netfront|opera m(ob|in)i|palm( os)?|phone|p(ixi|re)\/|plucker|pocket|psp|series(4|6)0|symbian|treo|up\.(browser|link)|vodafone|wap|windows ce|xda|xiino/i.test(a)||/1207|6310|6590|3gso|4thp|50[1-6]i|770s|802s|a wa|abac|ac(er|oo|s\-)|ai(ko|rn)|al(av|ca|co)|amoi|an(ex|ny|yw)|aptu|ar(ch|go)|as(te|us)|attw|au(di|\-m|r |s )|avan|be(ck|ll|nq)|bi(lb|rd)|bl(ac|az)|br(e|v)w|bumb|bw\-(n|u)|c55\/|capi|ccwa|cdm\-|cell|chtm|cldc|cmd\-|co(mp|nd)|craw|da(it|ll|ng)|dbte|dc\-s|devi|dica|dmob|do(c|p)o|ds(12|\-d)|el(49|ai)|em(l2|ul)|er(ic|k0)|esl8|ez([4-7]0|os|wa|ze)|fetc|fly(\-|_)|g1 u|g560|gene|gf\-5|g\-mo|go(\.w|od)|gr(ad|un)|haie|hcit|hd\-(m|p|t)|hei\-|hi(pt|ta)|hp( i|ip)|hs\-c|ht(c(\-| |_|a|g|p|s|t)|tp)|hu(aw|tc)|i\-(20|go|ma)|i230|iac( |\-|\/)|ibro|idea|ig01|ikom|im1k|inno|ipaq|iris|ja(t|v)a|jbro|jemu|jigs|kddi|keji|kgt( |\/)|klon|kpt |kwc\-|kyo(c|k)|le(no|xi)|lg( g|\/(k|l|u)|50|54|\-[a-w])|libw|lynx|m1\-w|m3ga|m50\/|ma(te|ui|xo)|mc(01|21|ca)|m\-cr|me(rc|ri)|mi(o8|oa|ts)|mmef|mo(01|02|bi|de|do|t(\-| |o|v)|zz)|mt(50|p1|v )|mwbp|mywa|n10[0-2]|n20[2-3]|n30(0|2)|n50(0|2|5)|n7(0(0|1)|10)|ne((c|m)\-|on|tf|wf|wg|wt)|nok(6|i)|nzph|o2im|op(ti|wv)|oran|owg1|p800|pan(a|d|t)|pdxg|pg(13|\-([1-8]|c))|phil|pire|pl(ay|uc)|pn\-2|po(ck|rt|se)|prox|psio|pt\-g|qa\-a|qc(07|12|21|32|60|\-[2-7]|i\-)|qtek|r380|r600|raks|rim9|ro(ve|zo)|s55\/|sa(ge|ma|mm|ms|ny|va)|sc(01|h\-|oo|p\-)|sdk\/|se(c(\-|0|1)|47|mc|nd|ri)|sgh\-|shar|sie(\-|m)|sk\-0|sl(45|id)|sm(al|ar|b3|it|t5)|so(ft|ny)|sp(01|h\-|v\-|v )|sy(01|mb)|t2(18|50)|t6(00|10|18)|ta(gt|lk)|tcl\-|tdg\-|tel(i|m)|tim\-|t\-mo|to(pl|sh)|ts(70|m\-|m3|m5)|tx\-9|up(\.b|g1|si)|utst|v400|v750|veri|vi(rg|te)|vk(40|5[0-3]|\-v)|vm40|voda|vulc|vx(52|53|60|61|70|80|81|83|85|98)|w3c(\-| )|webc|whit|wi(g |nc|nw)|wmlb|wonu|x700|yas\-|your|zeto|zte\-/i.test(a.substr(0,4))) check = true;})(navigator.userAgent||navigator.vendor||window.opera);
    return check;
};

function toggleFullscreen() {
    if ((document.fullScreenElement !== undefined && document.fullScreenElement === null) || 
                (document.msFullscreenElement !== undefined && document.msFullscreenElement === null) || 
                (document.mozFullScreen !== undefined && !document.mozFullScreen) || 
                (document.webkitIsFullScreen !== undefined && !document.webkitIsFullScreen)) {
        if (document.body.requestFullScreen) {
            document.body.requestFullScreen();
            screen.orientation.lock('landscape');
        } else if (document.body.mozRequestFullScreen) {
            document.body.mozRequestFullScreen();
            screen.mozLockOrientation.lock('landscape');
        } else if (document.body.webkitRequestFullScreen) {
            document.body.webkitRequestFullScreen(Element.ALLOW_KEYBOARD_INPUT);
            screen.orientation.lock('landscape');
        } else if (document.body.msRequestFullscreen) {
            document.body.msRequestFullscreen();
            screen.msLockOrientation.lock('landscape');
        }
        // screen.lockOrientation('landscape');
        $('#fullscreenAlert').fadeOut();
    } else {
        if (document.cancelFullScreen) {
            document.cancelFullScreen();
        } else if (document.mozCancelFullScreen) {
            document.mozCancelFullScreen();
        } else if (document.webkitCancelFullScreen) {
            document.webkitCancelFullScreen();
        } else if (document.msExitFullscreen) {
            document.msExitFullscreen();
        }
    }
}

function exitHandler() {
    if ((document.fullScreenElement !== undefined && document.fullScreenElement === null) || 
            (document.msFullscreenElement !== undefined && document.msFullscreenElement === null) || 
            (document.mozFullScreen !== undefined && !document.mozFullScreen) || 
            (document.webkitIsFullScreen !== undefined && !document.webkitIsFullScreen)) {
        $('#fullscreenAlert').fadeIn();
    } else {
        $('#fullscreenAlert').fadeOut();
    }
}

function hidefsalert() {
    $('#fullscreenAlert').fadeOut();
}

class gameSound {
    constructor (src) {
        this.sound = document.createElement('audio');
        this.sound.src = src;
        this.sound.setAttribute('preload', 'auto');
        this.sound.setAttribute('controls', 'none');
        this.sound.style.display = 'none';
        document.body.appendChild(this.sound);
    }
    play() {
        this.sound.volume = cur_volume;
        this.sound.play();
    }
    stop() {
        this.sound.pause();
    }
}

const stop_sound = new gameSound('/public/stop.wav');
const woosh1_sound = new gameSound('/public/woosh_1.wav');
const woosh2_sound = new gameSound('/public/woosh_2.wav');