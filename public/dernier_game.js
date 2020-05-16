const auth_data = { room: sessionStorage.getItem('room'), token: sessionStorage.getItem('token') };
const socket = io.connect({ transports: ['websocket'] });
var cur_user_name = null;
var cur_user_role = null;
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
        if (cur_user_role == 'master') {
            $('#btnShuffle').parent().show();
            $('#btnReset').parent().show();
        }
        if (data.stats.Remaining > 0) {
            $('#btnDraw').attr('class', 'card');
        }
        if (data.last_used_card != -1) {
            $('#last_card').html(genCard(data.last_used_card.color, data.last_used_card.type, '-1', ''));
        }
        for (var key in data.stats) {
            $('#txtStats' + key).html(data.stats[key]);
        }
        data.cur_deck.forEach(function(s) {
            addCard(s.color, s.type, s.id);
        });
        data.players.forEach(function(p) {
            //console.log(p);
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
        if (data.room_info.invert_direction) 
            $('#playersStats > tbody').children().each(function(i, li) { $('#playersStats > tbody').prepend(li); });
        $('#player_' + data.room_info.cur_player.name).addClass('active');
        if (data.room_info.cur_player.name != cur_user_name) {
            $('#card_row').addClass('disabled');
        }
    }
});

socket.on('message_in', function(data) {
    pageLog(data);
});
socket.on('board_update', function(data) {
    switch (data.event) {
        case 'card_used':
            $('#last_card').html(genCard(data.used_card.color, data.used_card.type, '-1', ''));
            $('#last_card > .card').animate({ deg: Math.floor(Math.random() * 6) - 3 }, {
                duration: 200, step: function(now) { $(this).css({ transform: 'rotate(' + now + 'deg)' }); }
            });
            $('#' + data.action_by + '_cardList > .mini-card:last-child').remove();
            if (data.room_info.cur_player.name == cur_user_name) {
                showAlert('Your turn!');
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
            $('#last_card').html(genCard(data.last_used_card.color, data.last_used_card.type, '-1', ''));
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
            showAlert('A new game has started!');
            break;
        case 'deck_empty':
            $('#btnDraw').attr('class', 'card inactive');
            break;
        case 'change_turn':
            if (data.room_info.cur_player.name == cur_user_name) {
                showAlert('Your turn!');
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
            showAlert('You drew ' + data.trigger_data + ' cards and skipped a turn!');
            break;
        case 'stopped':
            pageLog('STOPPED');
            showPanel('#stop_panel', 3000);
            break;
        case 'choose_color':
            pageLog('Choose a color');
            showPanel('#choosecolor_panel');
            break;
        case 'color_chosen':
            pageLog('The color ' + data.trigger_data + ' has been chosen');
            showAlert('The color <span class="text-' + data.trigger_data + '">' + data.trigger_data + '</span> has been chosen');
            break;
        case 'uno_yelled':
            pageLog(data.trigger_data + ' yelled UNO!');
            showAlert(data.trigger_data + ': UNO!');
            break;
        case 'stop_requested':
            pageLog(data.trigger_data + ': stop');
            showAlert(data.trigger_data + ' yelled STOP!');
            break;
        case 'winner':
            $('#card_row').addClass('disabled');
            $('#btnDraw').addClass('disabled');
            pageLog(data.trigger_data + ' won the game!');
            showAlert(data.trigger_data + ': won!');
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
});

$('#btnShuffle').click(function() {
    socket.emit('shuffle_cards', { auth: auth_data });
});

$('#btnLogout').click(function() {
    sessionStorage.clear();
    pageLog('Logging out...');
    setTimeout(function() { $(location).attr('href', '/'); }, 500);
});

function pageLog(string) {
    if ($('#txtMessage').html().split('\n').length > 12)
        $('#txtMessage').html($('#txtMessage').html().replace(/^.*\n/g,""));
    $('#txtMessage').append(string + "\n");
}

$('#btnDraw').click(function() {
    if ($(this).hasClass('disabled')) {
        pageLog('Not your turn!');
        return;
    }
    socket.emit('draw_card', { auth: auth_data }, function(drawn, drawn_card) {
        addCard(drawn_card.color, drawn_card.type, drawn);
    });
});

$('.btnChoose').click(function() {
    const color = $(this).data('color');
    socket.emit('choose_color', { auth: auth_data, color: color }, function() {
        $('#choosecolor_panel').fadeOut();
        pageLog('You choose ' + color);
    });
});

$('#chatForm').submit(function(e) {
    e.preventDefault();
    socket.emit('message_out', { auth: auth_data, msg: $('#chatBox').val() });
    $('#chatBox').val('');
    return false;
});

function genCard(color, type, id, card_class = 'selectable') {
    var mark_c = type;
    var mark_t = type;
    switch (type) {
        case 'wild': mark_t = '<img src="/public/wild_backdrop.png">'; mark_c = ''; break;
        case 'wild4': mark_t = '&#xe901;'; mark_c = '<img src="/public/wild_plus4.png">'; break;
        case '&#x62;': mark_t = '&#xe902;'; break;
    }

    return `<div class="card ${color} ${card_class}" data-cardid="${id}">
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
        const elem = this;
        socket.emit('use_card', { auth: auth_data, used_card_id: $(this).attr('data-cardid') }, function() {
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