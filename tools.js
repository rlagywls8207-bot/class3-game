import { supabase } from './config.js';
import { requireRole } from './auth.js';
import { TEAM_COLORS } from './teams.js';

const $ = id => document.getElementById(id);
const $$ = selector => document.querySelectorAll(selector);

const params = new URLSearchParams(location.search);

const TOOLS = [
    'home',
    'wheel',
    'box',
    'paper',
    'timer',
    'stopwatch',
    'scoreboard'
];

const state = {
    profile: null,
    page: 'home',

    students: [],
    teams: [],
    attendance: [],
    games: [],
    participants: [],

    gameId: params.get('game') || '',

    wheel: {
        selected: new Set(),
        excluded: new Set(),
        history: [],
        angle: 0,
        running: false,
        winner: null
    },

    box: {
        selected: new Set(),
        excluded: new Set(),
        history: [],
        winners: [],
        running: false
    },

    paper: {
        sessions: [],
        sessionId: '',
        tickets: [],
        completed: new Set(),
        eligible: new Set(),
        studentId: null,
        ticket: null,
        busy: false
    },

    timer: {
        duration: 60000,
        remaining: 60000,
        deadline: 0,
        running: false,
        interval: null,
        lastSecond: null
    },

    stopwatch: {
        elapsed: 0,
        startedAt: 0,
        running: false,
        interval: null,
        laps: []
    },

    scoreboard: {
        gameId: '',
        scores: {
            1: 0,
            2: 0,
            3: 0,
            4: 0
        },
        undo: [],
        editingTeam: null
    }
};

let toastTimeout;
let audioContext;
let confirmCallback = null;
let refreshing = false;
let refreshTimeout;


/* ======================================
   01. 공통 함수
====================================== */

function escapeHtml(value) {
    return String(value ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
}

function today() {
    return new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Asia/Seoul',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).format(new Date());
}

function pad(value) {
    return String(value).padStart(2, '0');
}

function studentName(id) {
    const student = state.students.find(
        item => Number(item.id) === Number(id)
    );

    return student
        ? `${pad(student.id)} ${student.name}`
        : '알 수 없는 학생';
}

function teamName(id) {
    return state.teams.find(
        team => Number(team.id) === Number(id)
    )?.name || `${id}팀`;
}

function teamColor(id) {
    return TEAM_COLORS[id] || '#929eb3';
}

function toast(message) {
    $('toast').textContent = message;
    $('toast').hidden = false;

    clearTimeout(toastTimeout);

    toastTimeout = setTimeout(() => {
        $('toast').hidden = true;
    }, 2500);
}

function showError(message) {
    $('globalError').textContent = message;
    $('globalError').hidden = false;
}

function clearError() {
    $('globalError').hidden = true;
}

function openDialog(id) {
    $(id).hidden = false;
}

function closeDialog(id) {
    $(id).hidden = true;
}

function dialogError(id, message = '') {
    $(id).textContent = message;
    $(id).hidden = !message;
}

function askConfirm(title, message, callback) {
    $('confirmTitle').textContent = title;
    $('confirmMessage').textContent = message;

    confirmCallback = callback;

    openDialog('confirmDialog');
}

function wait(ms) {
    return new Promise(resolve => {
        setTimeout(resolve, ms);
    });
}

function safeRead(key, fallback) {
    try {
        const value = localStorage.getItem(key);

        return value === null
            ? fallback
            : JSON.parse(value);

    } catch {
        return fallback;
    }
}

function safeWrite(key, value) {
    try {
        localStorage.setItem(
            key,
            JSON.stringify(value)
        );

        return true;

    } catch {
        toast('기기에 상태를 저장하지 못했습니다.');
        return false;
    }
}


/* ======================================
   02. 무작위 추첨
====================================== */

function randomInt(max) {
    if (!Number.isInteger(max) || max <= 0) {
        throw new Error('추첨 대상이 없습니다.');
    }

    const array = new Uint32Array(1);

    const range = 4294967296;

    const limit = range - range % max;

    do {
        crypto.getRandomValues(array);
    } while (array[0] >= limit);

    return array[0] % max;
}

function shuffle(items) {
    const result = [...items];

    for (let i = result.length - 1; i > 0; i--) {
        const j = randomInt(i + 1);

        [result[i], result[j]] =
            [result[j], result[i]];
    }

    return result;
}


/* ======================================
   03. 효과음
====================================== */

function unlockAudio() {
    try {
        const AudioClass =
            window.AudioContext ||
            window.webkitAudioContext;

        if (!AudioClass) return;

        audioContext ||= new AudioClass();

        audioContext.resume().catch(() => {});

    } catch {}
}

function beep(
    frequency = 880,
    duration = 100,
    volume = .08
) {
    try {
        if (!audioContext) return;

        const oscillator =
            audioContext.createOscillator();

        const gain =
            audioContext.createGain();

        const start = audioContext.currentTime;

        oscillator.type = 'sine';
        oscillator.frequency.value = frequency;

        gain.gain.setValueAtTime(
            volume,
            start
        );

        gain.gain.exponentialRampToValueAtTime(
            .001,
            start + duration / 1000
        );

        oscillator.connect(gain);
        gain.connect(audioContext.destination);

        oscillator.start(start);

        oscillator.stop(
            start + duration / 1000
        );

    } catch {}
}

function victorySound() {
    [523, 659, 784, 1047].forEach(
        (frequency, index) => {
            setTimeout(() => {
                beep(frequency, 220);
            }, index * 140);
        }
    );
}


/* ======================================
   04. 데이터베이스 불러오기
====================================== */

async function loadData() {
    const responses = await Promise.all([

        supabase
            .from('students')
            .select('id,name,team_id')
            .order('id'),

        supabase
            .from('teams')
            .select('id,name,leader')
            .order('id'),

        supabase
            .from('attendance')
            .select('student_id,status')
            .eq('day', today()),

        supabase
            .from('games')
            .select('id,title,day,status,kind')
            .eq('day', today())
            .order('id'),

        supabase
            .from('game_participants')
            .select('game_id,student_id')
    ]);

    for (const response of responses) {
        if (response.error) {
            throw response.error;
        }
    }

    [
        state.students,
        state.teams,
        state.attendance,
        state.games,
        state.participants
    ] = responses.map(
        response => response.data || []
    );

    if (!state.gameId) {
        const running = state.games.find(
            game => game.status === 'running'
        );

        if (running) {
            state.gameId = String(running.id);
        }
    }
}

function isPresent(studentId) {
    return state.attendance.some(row =>
        Number(row.student_id) === Number(studentId) &&
        ['present', 'late'].includes(row.status)
    );
}

function getPresentIds() {
    return state.students
        .filter(student => isPresent(student.id))
        .map(student => Number(student.id));
}

function getParticipantIds() {
    if (!state.gameId) return [];

    return state.participants
        .filter(row =>
            String(row.game_id) === String(state.gameId)
        )
        .map(row => Number(row.student_id));
}


/* ======================================
   05. 화면 전환
====================================== */

function showPage(page) {
    if (!TOOLS.includes(page)) {
        page = 'home';
    }

    if (
        state.wheel.running ||
        state.box.running ||
        state.paper.busy
    ) {
        toast('현재 추첨이 끝날 때까지 기다려주세요.');
        return;
    }

    state.page = page;

    $$('.tool-page').forEach(section => {
        section.hidden =
            section.id !== `page-${page}`;
    });

    const url = new URL(location.href);

    if (page === 'home') {
        url.searchParams.delete('tool');
    } else {
        url.searchParams.set('tool', page);
    }

    history.replaceState(null, '', url);

    window.scrollTo(0, 0);

    if (page === 'wheel') {
        renderSelection('wheel');
        renderWheel();
        renderDrawHistory('wheel');
    }

    if (page === 'box') {
        renderSelection('box');
        renderBoxWinners();
        renderDrawHistory('box');
    }

    if (page === 'paper') {
        loadPaperSessions().catch(error => {
            showError(error.message);
        });
    }

    if (page === 'timer') {
        renderTimer();
    }

    if (page === 'stopwatch') {
        renderStopwatch();
        renderLaps();
    }

    if (page === 'scoreboard') {
        renderScoreboard();
    }
}


/* ======================================
   06. 학생 선택
====================================== */

function availableStudents(target) {
    const tool = state[target];

    return state.students.filter(student =>
        tool.selected.has(Number(student.id)) &&
        !tool.excluded.has(Number(student.id))
    );
}

function selectStudents(target, mode) {
    const tool = state[target];

    if (tool.running) return;

    let ids = [];

    if (mode === 'all') {
        ids = state.students.map(
            student => Number(student.id)
        );
    }

    if (mode === 'present') {
        ids = getPresentIds();
    }

    if (mode === 'participants') {
        ids = getParticipantIds();

        if (!ids.length) {
            toast('선택된 게임 참여자가 없습니다.');
            return;
        }
    }

    if (mode.startsWith('team-')) {
        const teamId = Number(mode.split('-')[1]);

        ids = state.students
            .filter(student =>
                Number(student.team_id) === teamId
            )
            .map(student => Number(student.id));
    }

    tool.selected = new Set(ids);

    renderSelection(target);

    if (target === 'wheel') {
        renderWheel();
    }
}

function toggleStudent(target, id) {
    const tool = state[target];

    if (tool.running) return;

    id = Number(id);

    if (tool.excluded.has(id)) {
        toast('이미 추첨된 학생입니다. 초기화 후 다시 선택할 수 있습니다.');
        return;
    }

    if (tool.selected.has(id)) {
        tool.selected.delete(id);
    } else {
        tool.selected.add(id);
    }

    renderSelection(target);

    if (target === 'wheel') {
        renderWheel();
    }
}

function renderSelection(target) {
    const tool = state[target];

    const grid = $(`${target}StudentGrid`);

    grid.innerHTML = state.students.map(student => {

        const id = Number(student.id);

        const selected = tool.selected.has(id);
        const excluded = tool.excluded.has(id);

        const classes = [
            'selection-student',
            selected ? 'selected' : '',
            excluded ? 'excluded' : '',
            !isPresent(id) ? 'not-present' : ''
        ].filter(Boolean).join(' ');

        return `
            <button
                class="${classes}"
                data-student="${id}"
                style="--team:${teamColor(student.team_id)}"
                aria-pressed="${selected && !excluded}"
                ${tool.running || excluded ? 'disabled' : ''}
            >
                <span class="selection-number">
                    ${pad(id)}
                </span>

                <span class="selection-name">
                    ${escapeHtml(student.name)}
                </span>

                <span class="selection-team">
                    ${escapeHtml(teamName(student.team_id))}
                </span>
            </button>
        `;

    }).join('');

    grid.querySelectorAll('[data-student]')
        .forEach(button => {

            button.onclick = () => {
                toggleStudent(
                    target,
                    button.dataset.student
                );
            };
        });

    const count = availableStudents(target).length;

    $(`${target}SelectedCount`).textContent =
        `${count}명`;

    if (target === 'wheel') {
        $('spinWheelButton').disabled =
            tool.running || count === 0;

        $('resetWheelButton').disabled =
            tool.running;
    }

    if (target === 'box') {
        $('drawBoxButton').disabled =
            tool.running || count === 0;

        $('resetBoxButton').disabled =
            tool.running;

        $('boxDrawCount').max =
            Math.max(1, count);
    }
}

function renderTeamFilters(target) {
    const container = $(`${target}TeamFilters`);

    container.innerHTML = state.teams.map(team => `
        <button
            data-team="${Number(team.id)}"
            style="color:${teamColor(team.id)}"
        >
            ${escapeHtml(team.name)}
        </button>
    `).join('');

    container.querySelectorAll('[data-team]')
        .forEach(button => {

            button.onclick = () => {
                selectStudents(
                    target,
                    `team-${button.dataset.team}`
                );
            };
        });
}


/* ======================================
   07. 룰렛 그리기
====================================== */

const WHEEL_COLORS = [
    '#d96666',
    '#547cdb',
    '#36a97c',
    '#c89d42',
    '#9873cf',
    '#ca6fa3',
    '#439dad',
    '#71829e'
];

function renderWheel(
    students = availableStudents('wheel'),
    angle = state.wheel.angle
) {
    const canvas = $('wheelCanvas');

    const ctx = canvas.getContext('2d');

    const size = canvas.width;

    const center = size / 2;
    const radius = center - 10;

    ctx.clearRect(0, 0, size, size);

    if (!students.length) {
        ctx.beginPath();

        ctx.arc(
            center,
            center,
            radius,
            0,
            Math.PI * 2
        );

        ctx.fillStyle = '#252e3e';
        ctx.fill();

        ctx.fillStyle = '#929eb3';
        ctx.font = 'bold 45px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        ctx.fillText(
            '학생을 선택하세요',
            center,
            center - 100
        );

        return;
    }

    const count = students.length;

    const segment = Math.PI * 2 / count;

    students.forEach((student, index) => {

        const start =
            angle + index * segment - Math.PI / 2;

        const end = start + segment;

        ctx.beginPath();
        ctx.moveTo(center, center);

        ctx.arc(
            center,
            center,
            radius,
            start,
            end
        );

        ctx.closePath();

        ctx.fillStyle =
            WHEEL_COLORS[index % WHEEL_COLORS.length];

        ctx.fill();

        ctx.strokeStyle = '#ffffff66';
        ctx.lineWidth = 3;
        ctx.stroke();

        ctx.save();

        ctx.translate(center, center);

        ctx.rotate(start + segment / 2);

        ctx.fillStyle = '#ffffff';

        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';

        const fontSize =
            count > 20 ? 27 :
            count > 12 ? 34 :
            count > 6 ? 42 : 55;

        ctx.font =
            `bold ${fontSize}px sans-serif`;

        ctx.fillText(
            `${pad(student.id)} ${student.name}`,
            radius - 30,
            0,
            radius - 100
        );

        ctx.restore();
    });

    ctx.beginPath();

    ctx.arc(
        center,
        center,
        radius,
        0,
        Math.PI * 2
    );

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 8;
    ctx.stroke();
}


/* ======================================
   08. 룰렛 회전
====================================== */

async function spinWheel() {
    const tool = state.wheel;

    if (tool.running) return;

    const students = availableStudents('wheel');

    if (!students.length) {
        toast('추첨할 학생을 선택하세요.');
        return;
    }

    unlockAudio();

    tool.running = true;

    renderSelection('wheel');

    $('wheelWinner').textContent = '추첨 중...';

    const winnerIndex = randomInt(students.length);

    const winner = students[winnerIndex];

    const segment =
        Math.PI * 2 / students.length;

    const fullCircle = Math.PI * 2;

    const startAngle = tool.angle;

    const target =
        -(winnerIndex + .5) * segment;

    const normalizedStart =
        ((startAngle % fullCircle) + fullCircle)
        % fullCircle;

    const normalizedTarget =
        ((target % fullCircle) + fullCircle)
        % fullCircle;

    const difference =
        (normalizedTarget -
        normalizedStart +
        fullCircle) % fullCircle;

    const rotation =
        fullCircle * (5 + randomInt(3)) +
        difference;

    const reducedMotion = matchMedia(
        '(prefers-reduced-motion: reduce)'
    ).matches;

    const duration = reducedMotion
        ? 300
        : Number($('wheelDuration').value) * 1000;

    const startedAt = performance.now();

    let previousSegment = -1;

    await new Promise(resolve => {

        function animate(now) {
            const progress = Math.min(
                1,
                (now - startedAt) / duration
            );

            const eased =
                1 - Math.pow(1 - progress, 4);

            tool.angle =
                startAngle + rotation * eased;

            renderWheel(students, tool.angle);

            const currentSegment =
                Math.floor(tool.angle / segment);

            if (
                currentSegment !== previousSegment &&
                $('wheelSound').checked &&
                !reducedMotion
            ) {
                beep(500, 35, .035);
            }

            previousSegment = currentSegment;

            if (progress < 1) {
                requestAnimationFrame(animate);
            } else {
                resolve();
            }
        }

        requestAnimationFrame(animate);
    });

    tool.angle =
        ((tool.angle % fullCircle) + fullCircle)
        % fullCircle;

    tool.winner = Number(winner.id);

    tool.history.push({
        id: Number(winner.id),
        time: Date.now()
    });

    $('wheelWinner').textContent =
        studentName(winner.id);

    if ($('wheelExcludeWinner').checked) {
        tool.excluded.add(Number(winner.id));
    }

    if ($('wheelSound').checked) {
        victorySound();
    }

    tool.running = false;

    renderSelection('wheel');
    renderDrawHistory('wheel');

    saveDrawState('wheel');
}


/* ======================================
   09. 인원 추첨 상자
====================================== */

async function drawBox() {
    const tool = state.box;

    if (tool.running) return;

    const students = availableStudents('box');

    const count = Number($('boxDrawCount').value);

    if (
        !Number.isInteger(count) ||
        count < 1 ||
        count > students.length
    ) {
        toast(
            `추첨 인원은 1~${students.length}명이어야 합니다.`
        );

        return;
    }

    unlockAudio();

    tool.running = true;
    tool.winners = [];

    renderSelection('box');

    $('boxWinners').innerHTML =
        '<div class="empty-state">추첨 중...</div>';

    $('lotteryBox').classList.add('shaking');

    const winners = shuffle(students).slice(0, count);

    try {
        if ($('boxSound').checked) {
            beep(440, 150);
        }

        await wait(1200);

        $('lotteryBox').classList.remove('shaking');

        for (const winner of winners) {

            const id = Number(winner.id);

            tool.winners.push(id);

            tool.history.push({
                id,
                time: Date.now()
            });

            if ($('boxExcludeWinner').checked) {
                tool.excluded.add(id);
            }

            renderBoxWinners();

            if ($('boxSound').checked) {
                beep(660, 100);
            }

            await wait(200);
        }

        if ($('boxSound').checked) {
            victorySound();
        }

    } finally {
        tool.running = false;

        $('lotteryBox').classList.remove('shaking');

        renderSelection('box');
        renderDrawHistory('box');

        saveDrawState('box');
    }
}

function renderBoxWinners() {
    const winners = state.box.winners;

    $('boxWinners').innerHTML = winners.length
        ? winners.map((id, index) => `
            <div class="winner-ticket">
                <small>추첨 ${index + 1}</small>
                <strong>
                    ${escapeHtml(studentName(id))}
                </strong>
            </div>
        `).join('')
        : `
            <div class="empty-state">
                추첨 결과가 여기에 표시됩니다.
            </div>
        `;
}


/* ======================================
   10. 추첨 기록 관리
====================================== */

function drawStorageKey(target) {
    return `class3-tool-${target}-${today()}`;
}

function saveDrawState(target) {
    const tool = state[target];

    safeWrite(drawStorageKey(target), {
        selected: [...tool.selected],
        excluded: [...tool.excluded],
        history: tool.history,
        winner: tool.winner ?? null,
        winners: tool.winners || []
    });
}

function restoreDrawState(target) {
    const tool = state[target];

    const saved = safeRead(
        drawStorageKey(target),
        null
    );

    const validIds = new Set(
        state.students.map(student => Number(student.id))
    );

    if (!saved) {
        tool.selected = new Set(
            state.gameId
                ? getParticipantIds()
                : getPresentIds()
        );

        return;
    }

    tool.selected = new Set(
        (saved.selected || []).filter(
            id => validIds.has(id)
        )
    );

    tool.excluded = new Set(
        (saved.excluded || []).filter(
            id => validIds.has(id)
        )
    );

    tool.history = saved.history || [];

    if (target === 'wheel') {
        tool.winner = saved.winner;

        $('wheelWinner').textContent =
            saved.winner
                ? studentName(saved.winner)
                : '—';
    }

    if (target === 'box') {
        tool.winners = saved.winners || [];
    }
}

function renderDrawHistory(target) {
    const history = state[target].history;

    $(`${target}History`).innerHTML =
        history.length

        ? [...history].reverse().map(
            (item, index) => `
                <div class="draw-history-row">

                    <span class="draw-history-order">
                        ${history.length - index}번째
                    </span>

                    <span class="draw-history-name">
                        ${escapeHtml(studentName(item.id))}
                    </span>

                    <small>
                        ${new Date(item.time)
                            .toLocaleTimeString('ko-KR', {
                                hour: '2-digit',
                                minute: '2-digit'
                            })}
                    </small>

                </div>
            `
        ).join('')

        : `
            <div class="empty-state">
                아직 추첨 기록이 없습니다.
            </div>
        `;
}

function resetDraw(target) {
    const tool = state[target];

    if (tool.running) return;

    tool.excluded.clear();

    if (target === 'wheel') {
        tool.angle = 0;
        tool.winner = null;

        $('wheelWinner').textContent = '—';

        renderWheel();
    }

    if (target === 'box') {
        tool.winners = [];

        renderBoxWinners();
    }

    renderSelection(target);

    saveDrawState(target);

    toast('추첨 대상이 초기화되었습니다.');
}

function clearDrawHistory(target) {
    if (state[target].running) return;

    askConfirm(
        '추첨 기록 삭제',
        '현재 기기의 추첨 기록을 삭제할까요?',
        () => {
            state[target].history = [];

            renderDrawHistory(target);
            saveDrawState(target);

            toast('추첨 기록을 삭제했습니다.');
        }
    );
}


/* ======================================
   11. 종이 뽑기 목록
====================================== */

async function loadPaperSessions() {
    const { data, error } = await supabase.rpc(
        'list_paper_sessions'
    );

    if (error) throw error;

    state.paper.sessions = data || [];

    const select = $('paperSessionSelect');

    const previous = state.paper.sessionId;

    select.innerHTML = `
        <option value="">
            뽑기를 선택하세요.
        </option>
    `;

    state.paper.sessions.forEach(session => {
        const option = document.createElement('option');

        option.value = session.id;

        option.textContent =
            `${session.title} (${session.remaining}장 남음)`;

        select.appendChild(option);
    });

    if (state.paper.sessions.some(
        session => String(session.id) === previous
    )) {
        select.value = previous;

    } else if (state.paper.sessions.length === 1) {
        select.value =
            String(state.paper.sessions[0].id);

    } else {
        select.value = '';
    }

    state.paper.sessionId = select.value;

    $('paperAdminButton').hidden =
        state.profile.role !== 'admin';

    await loadPaperBoard();
}


/* ======================================
   12. 종이 뽑기 현황
====================================== */

async function loadPaperBoard() {
    const paper = state.paper;

    if (!paper.sessionId) {
        $('paperContent').hidden = true;
        $('paperEmpty').hidden = false;
        return;
    }

    const sessionId = paper.sessionId;

    const { data, error } = await supabase.rpc(
        'get_paper_board',
        {
            p_session: Number(sessionId)
        }
    );

    if (error) throw error;

    if (paper.sessionId !== sessionId) {
        return;
    }

    paper.tickets = data.tickets || [];

    paper.completed = new Set(
        (data.completed_students || []).map(Number)
    );

    paper.eligible = new Set(
        (data.eligible_students || []).map(Number)
    );

    if (
        paper.completed.has(paper.studentId) ||
        !paper.eligible.has(paper.studentId)
    ) {
        paper.studentId = null;
    }

    $('paperBoardTitle').textContent =
        data.title || '행운의 종이 뽑기';

    $('paperEmpty').hidden = true;
    $('paperContent').hidden = false;

    renderPaperBoard();
    renderPaperStudents();
}

function renderPaperBoard() {
    const paper = state.paper;

    const used = paper.tickets.filter(
        ticket => ticket.used
    ).length;

    $('paperUsed').textContent = used;

    $('paperRemaining').textContent =
        paper.tickets.length - used;

    $('paperGrid').innerHTML =
        paper.tickets.map(ticket => `
            <button
                class="paper-ticket ${ticket.used ? 'used' : ''}"
                data-ticket="${Number(ticket.number)}"
                ${ticket.used || paper.busy ? 'disabled' : ''}
            >
                ${Number(ticket.number)}
            </button>
        `).join('');

    $('paperGrid')
        .querySelectorAll('[data-ticket]')
        .forEach(button => {

            button.onclick = () => {
                openPaperConfirmation(
                    Number(button.dataset.ticket)
                );
            };
        });

    $('paperSelectedStudent').textContent =
        paper.studentId
            ? studentName(paper.studentId)
            : '선택 없음';
}

function renderPaperStudents() {
    const paper = state.paper;

    const search = $('paperStudentSearch')
        .value.trim().toLowerCase();

    const students = state.students.filter(student => {

        const id = Number(student.id);

        return (
            paper.eligible.has(id) &&
            studentName(id).toLowerCase().includes(search)
        );
    });

    $('paperStudentList').innerHTML =
        students.map(student => {

            const id = Number(student.id);

            const completed = paper.completed.has(id);

            return `
                <button
                    class="paper-student-row
                        ${completed ? 'completed' : ''}
                        ${paper.studentId === id ? 'selected' : ''}"
                    data-paper-student="${id}"
                    ${completed || paper.busy ? 'disabled' : ''}
                >

                    <strong>
                        ${escapeHtml(studentName(id))}
                    </strong>

                    <small>
                        ${completed ? '완료' : '선택'}
                    </small>

                </button>
            `;

        }).join('');

    $('paperStudentList')
        .querySelectorAll('[data-paper-student]')
        .forEach(button => {

            button.onclick = () => {
                paper.studentId =
                    Number(button.dataset.paperStudent);

                $('paperCompleteMessage').hidden = true;

                renderPaperStudents();
                renderPaperBoard();
            };
        });
}


/* ======================================
   13. 종이 뽑기 확정
====================================== */

function openPaperConfirmation(number) {
    const paper = state.paper;

    if (paper.busy) return;

    if (!paper.studentId) {
        toast('먼저 학생을 선택하세요.');
        return;
    }

    if (
        paper.completed.has(paper.studentId) ||
        !paper.eligible.has(paper.studentId)
    ) {
        toast('뽑기를 진행할 수 없는 학생입니다.');
        return;
    }

    const ticket = paper.tickets.find(
        item => Number(item.number) === number
    );

    if (!ticket || ticket.used) {
        toast('이미 사용된 종이입니다.');
        return;
    }

    paper.ticket = number;

    $('paperConfirmStudent').textContent =
        studentName(paper.studentId);

    $('paperConfirmNumber').textContent = number;

    dialogError('paperConfirmError');

    openDialog('paperConfirmDialog');
}

async function confirmPaperDraw() {
    const paper = state.paper;

    if (paper.busy) return;

    paper.busy = true;

    $('confirmPaperDrawButton').disabled = true;

    $('paperSessionSelect').disabled = true;

    dialogError('paperConfirmError');

    try {
        const studentId = paper.studentId;

        const { error } = await supabase.rpc(
            'draw_paper_ticket',
            {
                p_session: Number(paper.sessionId),
                p_student: studentId,
                p_ticket: paper.ticket
            }
        );

        if (error) throw error;

        closeDialog('paperConfirmDialog');

        paper.studentId = null;
        paper.ticket = null;

        $('paperCompleteText').textContent =
            `${studentName(studentId)} 학생은 개인 화면에서 결과를 확인하세요.`;

        $('paperCompleteMessage').hidden = false;

        toast('뽑기가 완료되었습니다.');

        try {
            await loadPaperSessions();
        } catch {
            showError('뽑기는 완료되었으나 현황 갱신에 실패했습니다.');
        }

    } catch (error) {
        dialogError(
            'paperConfirmError',
            error.message || '뽑기에 실패했습니다.'
        );

    } finally {
        paper.busy = false;

        $('confirmPaperDrawButton').disabled = false;

        $('paperSessionSelect').disabled = false;

        renderPaperBoard();
        renderPaperStudents();
    }
}


/* ======================================
   14. 시간 표시 함수
====================================== */

function formatTime(ms, roundUp = false) {
    const seconds = Math.max(
        0,
        roundUp
            ? Math.ceil(ms / 1000)
            : Math.floor(ms / 1000)
    );

    const hours = Math.floor(seconds / 3600);

    const minutes =
        Math.floor(seconds / 60) % 60;

    const remaining = seconds % 60;

    return hours > 0
        ? `${pad(hours)}:${pad(minutes)}:${pad(remaining)}`
        : `${pad(minutes)}:${pad(remaining)}`;
}

function formatPreciseTime(ms) {
    const fraction =
        Math.floor(ms / 10) % 100;

    return `${formatTime(ms)}.${pad(fraction)}`;
}


/* ======================================
   15. 타이머
====================================== */

const MAX_TIMER = 86399000;

function timerRemaining() {
    const timer = state.timer;

    return timer.running
        ? Math.max(0, timer.deadline - Date.now())
        : timer.remaining;
}

function renderTimer() {
    const timer = state.timer;

    const remaining = timerRemaining();

    const seconds = Math.ceil(remaining / 1000);

    const display = $('timerDisplay');

    display.textContent =
        formatTime(remaining, true);

    display.classList.toggle(
        'warning',
        seconds <= 10 && seconds > 5
    );

    display.classList.toggle(
        'danger',
        seconds <= 5 && seconds > 0
    );

    display.classList.toggle(
        'finished',
        remaining === 0
    );

    $('timerProgress').style.width =
        `${Math.min(
            100,
            remaining / Math.max(1, timer.duration) * 100
        )}%`;

    $('timerStatus').textContent =
        remaining === 0
            ? '시간 종료'
            : timer.running
                ? '진행 중'
                : remaining === timer.duration
                    ? '시작 대기'
                    : '일시정지';

    $('timerStartButton').disabled =
        timer.running || remaining === 0;

    $('timerPauseButton').disabled =
        !timer.running;

    $('timerStartButton').textContent =
        remaining < timer.duration
            ? '계속'
            : '시작';
}

function timerTick() {
    const timer = state.timer;

    const remaining = timerRemaining();

    const seconds = Math.ceil(remaining / 1000);

    if (
        seconds >= 1 &&
        seconds <= 5 &&
        seconds !== timer.lastSecond &&
        $('timerWarningSound').checked
    ) {
        beep(700, 120);
    }

    timer.lastSecond = seconds;

    if (remaining <= 0) {
        clearInterval(timer.interval);

        timer.interval = null;
        timer.running = false;
        timer.remaining = 0;

        if ($('timerSound').checked) {
            beep(1000, 700, .15);
        }

        toast('제한 시간이 종료되었습니다.');
    }

    renderTimer();
}

function startTimer() {
    const timer = state.timer;

    if (timer.running || timer.remaining <= 0) {
        return;
    }

    unlockAudio();

    timer.running = true;

    timer.deadline =
        Date.now() + timer.remaining;

    timer.lastSecond = null;

    timer.interval = setInterval(timerTick, 50);

    timerTick();
}

function pauseTimer() {
    const timer = state.timer;

    if (!timer.running) return;

    timer.remaining = timerRemaining();

    timer.running = false;

    clearInterval(timer.interval);

    timer.interval = null;

    renderTimer();
}

function resetTimer() {
    const timer = state.timer;

    clearInterval(timer.interval);

    timer.interval = null;
    timer.running = false;

    timer.remaining = timer.duration;

    timer.lastSecond = null;

    renderTimer();
}

function setTimer(seconds) {
    if (
        !Number.isInteger(seconds) ||
        seconds < 1 ||
        seconds > 86399
    ) {
        toast('1초~23시간 59분 59초로 설정하세요.');
        return;
    }

    state.timer.duration = seconds * 1000;

    $('timerHours').value =
        Math.floor(seconds / 3600);

    $('timerMinutes').value =
        Math.floor(seconds / 60) % 60;

    $('timerSeconds').value = seconds % 60;

    resetTimer();
}

function applyTimerSettings() {
    const hours = Number($('timerHours').value);
    const minutes = Number($('timerMinutes').value);
    const seconds = Number($('timerSeconds').value);

    if (
        !Number.isInteger(hours) ||
        !Number.isInteger(minutes) ||
        !Number.isInteger(seconds) ||
        hours < 0 || hours > 23 ||
        minutes < 0 || minutes > 59 ||
        seconds < 0 || seconds > 59
    ) {
        toast('올바른 시간을 입력하세요.');
        return;
    }

    setTimer(
        hours * 3600 +
        minutes * 60 +
        seconds
    );
}

function adjustTimer(seconds) {
    const timer = state.timer;

    const remaining = Math.max(
        0,
        Math.min(
            MAX_TIMER,
            timerRemaining() + seconds * 1000
        )
    );

    timer.remaining = remaining;

    if (remaining > timer.duration) {
        timer.duration = remaining;
    }

    if (timer.running) {
        timer.deadline =
            Date.now() + remaining;

        timerTick();
    } else {
        renderTimer();
    }
}


/* ======================================
   16. 스톱워치
====================================== */

function stopwatchElapsed() {
    const stopwatch = state.stopwatch;

    return stopwatch.elapsed +
        (
            stopwatch.running
                ? performance.now() - stopwatch.startedAt
                : 0
        );
}

function renderStopwatch() {
    const stopwatch = state.stopwatch;

    const elapsed = stopwatchElapsed();

    $('stopwatchDisplay').textContent =
        formatTime(elapsed);

    $('stopwatchFraction').textContent =
        `.${pad(Math.floor(elapsed / 10) % 100)}`;

    $('stopwatchStatus').textContent =
        stopwatch.running
            ? '측정 중'
            : elapsed > 0
                ? '일시정지'
                : '시작 대기';

    $('stopwatchStartButton').disabled =
        stopwatch.running;

    $('stopwatchPauseButton').disabled =
        !stopwatch.running;

    $('stopwatchLapButton').disabled =
        !stopwatch.running;

    $('stopwatchStartButton').textContent =
        elapsed > 0 ? '계속' : '시작';
}

function startStopwatch() {
    const stopwatch = state.stopwatch;

    if (stopwatch.running) return;

    stopwatch.running = true;

    stopwatch.startedAt = performance.now();

    stopwatch.interval = setInterval(
        renderStopwatch,
        16
    );

    renderStopwatch();
}

function pauseStopwatch() {
    const stopwatch = state.stopwatch;

    if (!stopwatch.running) return;

    stopwatch.elapsed = stopwatchElapsed();

    stopwatch.running = false;

    clearInterval(stopwatch.interval);

    stopwatch.interval = null;

    renderStopwatch();
}

function resetStopwatch() {
    const stopwatch = state.stopwatch;

    clearInterval(stopwatch.interval);

    stopwatch.interval = null;
    stopwatch.running = false;
    stopwatch.elapsed = 0;
    stopwatch.startedAt = 0;
    stopwatch.laps = [];

    renderStopwatch();
    renderLaps();
}

function addLap() {
    const stopwatch = state.stopwatch;

    if (!stopwatch.running) return;

    const total = stopwatchElapsed();

    const previous =
        stopwatch.laps.at(-1)?.total || 0;

    stopwatch.laps.push({
        number: stopwatch.laps.length + 1,
        duration: total - previous,
        total
    });

    renderLaps();
}

function renderLaps() {
    const laps = state.stopwatch.laps;

    $('lapCount').textContent =
        `${laps.length}개`;

    if (!laps.length) {
        $('lapList').innerHTML = `
            <div class="empty-state">
                아직 기록이 없습니다.
            </div>
        `;

        return;
    }

    const fastest = Math.min(
        ...laps.map(lap => lap.duration)
    );

    const slowest = Math.max(
        ...laps.map(lap => lap.duration)
    );

    $('lapList').innerHTML =
        [...laps].reverse().map(lap => `
            <div class="lap-row
                ${laps.length > 1 && fastest !== slowest
                    ? lap.duration === fastest
                        ? 'fastest'
                        : lap.duration === slowest
                            ? 'slowest'
                            : ''
                    : ''
                }
            ">
                <span>LAP ${lap.number}</span>

                <strong>
                    ${formatPreciseTime(lap.duration)}
                </strong>

                <span>
                    ${formatPreciseTime(lap.total)}
                </span>
            </div>
        `).join('');
}


/* ======================================
   17. 팀 점수판 상태
====================================== */

function scoreboardKey() {
    const id = state.scoreboard.gameId;

    return id
        ? `class3-match-score-${id}`
        : 'class3-free-scoreboard';
}

function saveScores() {
    safeWrite(
        scoreboardKey(),
        state.scoreboard.scores
    );
}

function restoreScores() {
    const saved = safeRead(
        scoreboardKey(),
        {}
    );

    state.scoreboard.scores = {};

    for (let id = 1; id <= 4; id++) {
        const value = Number(saved[id]);

        state.scoreboard.scores[id] =
            Number.isSafeInteger(value)
                ? value
                : 0;
    }

    state.scoreboard.undo = [];
}

function pushScoreHistory() {
    const scoreboard = state.scoreboard;

    scoreboard.undo.push({
        ...scoreboard.scores
    });

    if (scoreboard.undo.length > 100) {
        scoreboard.undo.shift();
    }
}

function renderGameOptions() {
    const select = $('scoreboardGameSelect');

    select.innerHTML = `
        <option value="">
            자유 점수판
        </option>
    `;

    state.games
        .filter(game => game.status === 'running')
        .forEach(game => {

            const option =
                document.createElement('option');

            option.value = game.id;

            option.textContent = game.title;

            select.appendChild(option);
        });

    select.value = state.scoreboard.gameId;

    if (
        state.scoreboard.gameId &&
        select.value !== state.scoreboard.gameId
    ) {
        state.scoreboard.gameId = '';

        restoreScores();
    }
}


/* ======================================
   18. 점수판 렌더링
====================================== */

function renderScoreboard() {
    const scoreboard = state.scoreboard;

    const scores = scoreboard.scores;

    const highest = Math.max(
        ...Object.values(scores)
    );

    const allEqual =
        new Set(Object.values(scores)).size === 1;

    const step = Number($('scoreStep').value);

    const displayStep =
        Number.isInteger(step) && step > 0
            ? Math.min(step, 10000)
            : 1;

    const game = state.games.find(
        item =>
            String(item.id) === scoreboard.gameId
    );

    $('scoreboardGameTitle').textContent =
        game ? game.title : '자유 점수판';

    $('scoreboardGrid').innerHTML =
        [1, 2, 3, 4].map(id => {

            const leader =
                !allEqual &&
                scores[id] === highest &&
                $('scoreboardShowLeader').checked;

            return `
                <div class="scoreboard-card"
                     style="--team:${teamColor(id)}">

                    <div class="scoreboard-team">
                        ${escapeHtml(teamName(id))}
                    </div>

                    <div class="scoreboard-leader">
                        ${leader ? '현재 선두' : ''}
                    </div>

                    <div class="scoreboard-value">
                        ${scores[id]}
                    </div>

                    <div class="scoreboard-controls">

                        <button
                            data-score-team="${id}"
                            data-score-direction="-1">
                            −${displayStep}
                        </button>

                        <button
                            class="primary"
                            data-score-team="${id}"
                            data-score-direction="1">
                            +${displayStep}
                        </button>

                    </div>

                    <button
                        class="scoreboard-edit"
                        data-edit-score="${id}">
                        직접 입력
                    </button>

                </div>
            `;

        }).join('');

    $$('[data-score-team]').forEach(button => {

        button.onclick = () => {
            changeScore(
                Number(button.dataset.scoreTeam),
                Number(button.dataset.scoreDirection)
            );
        };
    });

    $$('[data-edit-score]').forEach(button => {

        button.onclick = () => {
            openScoreEdit(
                Number(button.dataset.editScore)
            );
        };
    });

    $('scoreboardUndoButton').disabled =
        scoreboard.undo.length === 0;
}


/* ======================================
   19. 점수 변경
====================================== */

function setScore(id, value) {
    if (
        ![1, 2, 3, 4].includes(id) ||
        !Number.isSafeInteger(value) ||
        Math.abs(value) > 999999
    ) {
        throw new Error('올바른 점수를 입력하세요.');
    }

    if (!$('scoreboardAllowNegative').checked) {
        value = Math.max(0, value);
    }

    if (state.scoreboard.scores[id] === value) {
        return;
    }

    pushScoreHistory();

    state.scoreboard.scores[id] = value;

    saveScores();

    renderScoreboard();

    if ($('scoreboardSound').checked) {
        unlockAudio();
        beep(660, 80);
    }
}

function changeScore(id, direction) {
    const step = Number($('scoreStep').value);

    if (
        !Number.isInteger(step) ||
        step < 1 ||
        step > 10000
    ) {
        toast('증감 단위는 1~10000이어야 합니다.');
        return;
    }

    try {
        setScore(
            id,
            state.scoreboard.scores[id] +
            step * direction
        );

    } catch (error) {
        toast(error.message);
    }
}

function undoScore() {
    const scoreboard = state.scoreboard;

    if (!scoreboard.undo.length) return;

    scoreboard.scores =
        scoreboard.undo.pop();

    saveScores();

    renderScoreboard();
}

function resetScoreboard() {
    askConfirm(
        '점수판 초기화',
        '4개 팀의 진행 점수를 모두 0점으로 변경할까요?',
        () => {
            pushScoreHistory();

            state.scoreboard.scores = {
                1: 0,
                2: 0,
                3: 0,
                4: 0
            };

            saveScores();
            renderScoreboard();

            toast('점수판을 초기화했습니다.');
        }
    );
}

function openScoreEdit(id) {
    state.scoreboard.editingTeam = id;

    $('scoreEditTeam').textContent =
        teamName(id);

    $('scoreEditTeam').style.color =
        teamColor(id);

    $('scoreEditValue').value =
        state.scoreboard.scores[id];

    dialogError('scoreEditError');

    openDialog('scoreEditDialog');
}

function confirmScoreEdit() {
    const id = state.scoreboard.editingTeam;

    const raw = $('scoreEditValue').value.trim();

    if (!raw) {
        dialogError(
            'scoreEditError',
            '점수를 입력하세요.'
        );

        return;
    }

    const value = Number(raw);

    if (
        value < 0 &&
        !$('scoreboardAllowNegative').checked
    ) {
        dialogError(
            'scoreEditError',
            '음수 점수 허용 옵션을 먼저 켜주세요.'
        );

        return;
    }

    try {
        setScore(id, value);

        closeDialog('scoreEditDialog');

    } catch (error) {
        dialogError(
            'scoreEditError',
            error.message
        );
    }
}


/* ======================================
   20. 전체화면
====================================== */

async function toggleFullscreen() {
    try {
        if (document.fullscreenElement) {
            await document.exitFullscreen();
        } else {
            await document.documentElement
                .requestFullscreen();
        }

    } catch {
        toast('이 기기에서는 전체화면을 지원하지 않습니다.');
    }
}


/* ======================================
   21. 데이터 갱신
====================================== */

async function refreshData() {
    if (
        refreshing ||
        state.wheel.running ||
        state.box.running ||
        state.paper.busy
    ) {
        return;
    }

    refreshing = true;

    try {
        await loadData();

        clearError();

        renderTeamFilters('wheel');
        renderTeamFilters('box');

        renderSelection('wheel');
        renderSelection('box');

        renderGameOptions();

        if (state.page === 'paper') {
            await loadPaperSessions();
        }

        if (state.page === 'scoreboard') {
            renderScoreboard();
        }

    } catch (error) {
        showError(error.message);

    } finally {
        refreshing = false;
    }
}

function scheduleRefresh() {
    clearTimeout(refreshTimeout);

    refreshTimeout = setTimeout(
        refreshData,
        350
    );
}

function subscribeRealtime() {
    let channel = supabase.channel(
        `tools-${crypto.randomUUID()}`
    );

    [
        'students',
        'teams',
        'attendance',
        'games',
        'game_participants',
        'draw_sessions'
    ].forEach(table => {

        channel = channel.on(
            'postgres_changes',
            {
                event: '*',
                schema: 'public',
                table
            },
            scheduleRefresh
        );
    });

    channel.subscribe();

    setInterval(() => {
        if (!document.hidden) {
            refreshData();
        }
    }, 15000);

    document.addEventListener(
        'visibilitychange',
        () => {
            if (!document.hidden) {
                refreshData();
            }
        }
    );

    window.addEventListener(
        'online',
        refreshData
    );
}


/* ======================================
   22. 버튼 연결
====================================== */

function bindEvents() {
    $$('[data-tool]').forEach(button => {
        button.onclick = () => {
            showPage(button.dataset.tool);
        };
    });

    $$('[data-select]').forEach(button => {
        button.onclick = () => {
            selectStudents(
                button.dataset.target,
                button.dataset.select
            );

            saveDrawState(button.dataset.target);
        };
    });

    $('homeButton').onclick =
        () => showPage('home');

    $('backButton').onclick = () => {
        if (
            state.wheel.running ||
            state.box.running ||
            state.paper.busy
        ) {
            toast('추첨이 진행 중입니다.');
            return;
        }

        const leave = () => {
            location.href = './display.html';
        };

        if (
            state.timer.running ||
            state.stopwatch.running
        ) {
            askConfirm(
                '전자칠판으로 돌아가기',
                '진행 중인 시간 측정이 종료됩니다. 이동할까요?',
                leave
            );
        } else {
            leave();
        }
    };

    $('refreshButton').onclick = refreshData;

    $('fullscreenButton').onclick =
        toggleFullscreen;

    document.addEventListener(
        'fullscreenchange',
        () => {
            $('fullscreenButton').textContent =
                document.fullscreenElement
                    ? '전체화면 해제'
                    : '전체화면';
        }
    );

    /* 룰렛 */

    $('spinWheelButton').onclick = spinWheel;

    $('resetWheelButton').onclick =
        () => resetDraw('wheel');

    $('clearWheelHistoryButton').onclick =
        () => clearDrawHistory('wheel');

    /* 인원 추첨 상자 */

    $('drawBoxButton').onclick = drawBox;

    $('resetBoxButton').onclick =
        () => resetDraw('box');

    $('clearBoxHistoryButton').onclick =
        () => clearDrawHistory('box');

    /* 종이 뽑기 */

    $('paperSessionSelect').onchange = event => {
        state.paper.sessionId = event.target.value;

        state.paper.studentId = null;

        $('paperCompleteMessage').hidden = true;

        loadPaperBoard().catch(error => {
            showError(error.message);
        });
    };

    $('refreshPaperButton').onclick = () => {
        if (state.paper.busy) return;

        loadPaperSessions().catch(error => {
            showError(error.message);
        });
    };

    $('paperStudentSearch').oninput =
        renderPaperStudents;

    $('confirmPaperDrawButton').onclick =
        confirmPaperDraw;

    $('paperAdminButton').onclick = () => {
        location.href = './admin.html';
    };

    /* 타이머 */

    $('timerStartButton').onclick = startTimer;
    $('timerPauseButton').onclick = pauseTimer;
    $('timerResetButton').onclick = resetTimer;

    $('applyTimerButton').onclick =
        applyTimerSettings;

    $$('[data-timer-preset]').forEach(button => {
        button.onclick = () => {
            setTimer(
                Number(button.dataset.timerPreset)
            );
        };
    });

    $$('[data-timer-adjust]').forEach(button => {
        button.onclick = () => {
            adjustTimer(
                Number(button.dataset.timerAdjust)
            );
        };
    });

    /* 스톱워치 */

    $('stopwatchStartButton').onclick =
        startStopwatch;

    $('stopwatchPauseButton').onclick =
        pauseStopwatch;

    $('stopwatchResetButton').onclick =
        resetStopwatch;

    $('stopwatchLapButton').onclick =
        addLap;

    /* 점수판 */

    $('scoreboardGameSelect').onchange = event => {
        state.scoreboard.gameId =
            event.target.value;

        restoreScores();
        renderScoreboard();
    };

    $('scoreStep').oninput =
        renderScoreboard;

    $('scoreboardShowLeader').onchange =
        renderScoreboard;

    $('scoreboardAllowNegative').onchange = () => {
        if (!$('scoreboardAllowNegative').checked) {

            const scores = state.scoreboard.scores;

            if (Object.values(scores).some(
                score => score < 0
            )) {
                pushScoreHistory();

                for (const id of [1, 2, 3, 4]) {
                    scores[id] = Math.max(
                        0,
                        scores[id]
                    );
                }

                saveScores();
            }
        }

        renderScoreboard();
    };

    $('scoreboardUndoButton').onclick =
        undoScore;

    $('resetScoreboardButton').onclick =
        resetScoreboard;

    $('confirmScoreEditButton').onclick =
        confirmScoreEdit;

    $('scoreEditValue').onkeydown = event => {
        if (event.key === 'Enter') {
            confirmScoreEdit();
        }
    };

    /* 공통 팝업 */

    $$('[data-close]').forEach(button => {
        button.onclick = () => {

            if (state.paper.busy) return;

            closeDialog(button.dataset.close);
        };
    });

    $('cancelActionButton').onclick = () => {
        confirmCallback = null;

        closeDialog('confirmDialog');
    };

    $('confirmActionButton').onclick = () => {
        const callback = confirmCallback;

        confirmCallback = null;

        closeDialog('confirmDialog');

        if (callback) callback();
    };

    /* 다른 탭에서 변경한 점수 반영 */

    window.addEventListener('storage', event => {

        if (event.key === scoreboardKey()) {
            restoreScores();

            if (state.page === 'scoreboard') {
                renderScoreboard();
            }
        }
    });

    /* 페이지 종료 경고 */

    window.addEventListener(
        'beforeunload',
        event => {
            if (
                state.timer.running ||
                state.stopwatch.running ||
                state.wheel.running ||
                state.box.running ||
                state.paper.busy
            ) {
                event.preventDefault();

                event.returnValue = '';
            }
        }
    );
}


/* ======================================
   23. 초기 실행
====================================== */

async function initialize() {
    try {
        $('loadingMessage').textContent =
            '접근 권한을 확인하는 중입니다.';

        const profile = await requireRole([
            'admin',
            'display'
        ]);

        if (!profile) return;

        state.profile = profile;

        $('loadingMessage').textContent =
            '학생 및 게임 정보를 불러오는 중입니다.';

        await loadData();

        restoreDrawState('wheel');
        restoreDrawState('box');

        state.scoreboard.gameId =
            state.games.some(game =>
                String(game.id) === state.gameId &&
                game.status === 'running'
            )
                ? state.gameId
                : '';

        restoreScores();

        bindEvents();

        renderTeamFilters('wheel');
        renderTeamFilters('box');

        renderSelection('wheel');
        renderSelection('box');

        renderGameOptions();

        renderTimer();
        renderStopwatch();
        renderLaps();
        renderScoreboard();

        $('loadingScreen').hidden = true;
        $('toolsApp').hidden = false;

        const requestedTool =
            params.get('tool') || 'home';

        showPage(requestedTool);

        subscribeRealtime();

        supabase.auth.onAuthStateChange(event => {
            if (event === 'SIGNED_OUT') {
                location.href = './index.html';
            }
        });

    } catch (error) {
        console.error(error);

        $('loadingMessage').textContent =
            error.message ||
            '게임 도구판을 불러오지 못했습니다.';

        const retry = document.createElement('button');

        retry.textContent = '다시 시도';

        retry.onclick = () => location.reload();

        const back = document.createElement('button');

        back.textContent = '로그인 화면으로 돌아가기';

        back.onclick = () => {
            location.href = './index.html';
        };

        $('loadingScreen').append(retry, back);
    }
}

initialize();
