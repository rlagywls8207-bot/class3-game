import { supabase } from './config.js';

import {
    requireRole,
    getProfile,
    logout
} from './auth.js';

import {
    TEAM_COLORS,
    getTeamStatistics,
    getTeamAttendance
} from './teams.js';

const $ = id => document.getElementById(id);

const state = {
    profile: null,
    students: [],
    teams: [],
    attendance: [],
    games: [],
    results: [],
    participants: [],
    ranking: [],
    teamStats: [],
    teamAttendance: [],
    polls: [],

    page: 'home',

    selectedStudent: null,
    selectedGame: null,

    selectedParticipants: new Set(),

    slideGame: null,
    slideIndex: 0,

    resultGame: null,
    runningGame: null,

    scores: {
        1: 0,
        2: 0,
        3: 0,
        4: 0
    },

    ranks: {
        1: 1,
        2: 2,
        3: 3,
        4: 4
    },

    loading: false,
    pendingRefresh: false
};

let realtimeChannel = null;
let refreshTimer = null;
let toastTimer = null;
let lastDate = null;
let activeSlideTimers = [];


// ========================================
// 01. 공통 설정
// ========================================

const PAGE_TITLES = {
    home: '오늘의 출석',
    slides: '게임 설명',
    game: '게임 진행',
    results: '게임 결과 발표',
    tools: '게임 도구판',
    ranking: '시즌 순위'
};

const ATTENDANCE_LABELS = {
    present: '출석',
    late: '지각',
    early: '조퇴',
    late_early: '지각 및 조퇴',
    absent: '결석',
    unchecked: '미확인'
};

const GAME_STATUS = {
    planned: '진행 예정',
    running: '진행 중',
    finished: '진행 완료'
};

const CATEGORY_LABELS = {
    fitness: '체력',
    intelligence: '지력',
    art: '예술감각',
    trend: '트렌드'
};


// ========================================
// 02. 공통 유틸리티
// ========================================

function esc(value) {
    return String(value ?? '').replace(
        /[&<>"']/g,
        c => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;'
        })[c]
    );
}

function number(value) {
    return Number(value ?? 0);
}

function formatNumber(value) {
    return number(value).toLocaleString('ko-KR');
}

function studentNumber(id) {
    return String(id).padStart(2, '0');
}

function sameId(a, b) {
    return String(a) === String(b);
}

function today() {

    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Seoul',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(new Date());

    const get = type =>
        parts.find(p => p.type === type)?.value;

    return `${get('year')}-${get('month')}-${get('day')}`;

}

function formatDate(value) {
    return String(value ?? '').replace(/-/g, '.');
}

function setText(id, value) {
    if ($(id)) {
        $(id).textContent = value;
    }
}

function empty(message) {
    return `<p class="empty">${esc(message)}</p>`;
}

function unwrap(result) {

    if (result.error) {
        throw new Error(result.error.message);
    }

    return result.data ?? [];

}

function isAdmin() {
    return state.profile?.role === 'admin';
}

function getTeam(id) {
    return state.teams.find(t => sameId(t.id, id));
}

function getStudent(id) {
    return state.students.find(s => sameId(s.id, id));
}

function getGame(id) {
    return state.games.find(g => sameId(g.id, id));
}

function teamName(id) {
    return getTeam(id)?.name ?? `${id}팀`;
}

function teamColor(id) {
    return TEAM_COLORS[id] ?? '#819bff';
}

function attendanceStatus(id) {

    return state.attendance.find(
        a => sameId(a.student_id, id)
    )?.status ?? 'unchecked';

}

function isAtSchool(id) {

    return ['present', 'late'].includes(
        attendanceStatus(id)
    );

}


// ========================================
// 03. 오류 및 알림
// ========================================

function toast(message) {

    clearTimeout(toastTimer);

    setText('toast', message);
    $('toast').hidden = false;

    toastTimer = setTimeout(() => {
        $('toast').hidden = true;
    }, 3000);

}

function showError(message) {

    setText('globalError', message);
    $('globalError').hidden = false;

}

function clearError() {

    setText('globalError', '');
    $('globalError').hidden = true;

}

function dialogError(id, message = '') {

    setText(id, message);
    $(id).hidden = !message;

}

function openDialog(id) {
    $(id).hidden = false;
}

function closeDialog(id) {
    $(id).hidden = true;
}

async function runButton(button, action) {

    if (button.disabled) return;

    button.disabled = true;

    try {
        await action();
    } finally {
        button.disabled = false;
    }

}


// ========================================
// 04. 시계
// ========================================

function updateClock() {

    const now = new Date();

    setText(
        'clock',
        new Intl.DateTimeFormat('ko-KR', {
            timeZone: 'Asia/Seoul',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false
        }).format(now)
    );

    setText(
        'currentDate',
        new Intl.DateTimeFormat('ko-KR', {
            timeZone: 'Asia/Seoul',
            year: 'numeric',
            month: 'long',
            day: 'numeric',
            weekday: 'long'
        }).format(now)
    );

    const date = today();

    if (lastDate && lastDate !== date) {
        scheduleRefresh();
    }

    lastDate = date;

}


// ========================================
// 05. 화면 전환
// ========================================

function showPage(page) {

    if (!$(`page-${page}`)) return;

    if (state.page === 'slides' && page !== 'slides') {
        stopSlideTimers();
    }

    state.page = page;

    document.querySelectorAll('.display-page')
        .forEach(element => {

            element.classList.toggle(
                'active',
                element.id === `page-${page}`
            );

        });

    document.querySelectorAll('.sidebar-button')
        .forEach(button => {

            button.classList.toggle(
                'active',
                button.dataset.page === page
            );

        });

    setText(
        'pageTitle',
        PAGE_TITLES[page] ?? '3반게임'
    );

    document.querySelector('.display-main')
        .scrollTo(0, 0);

    if (page === 'slides') {
        renderSlide();
    }

    if (page === 'results') {
        renderResults();
    }

    if (page === 'ranking') {
        renderRanking();
    }

}


// ========================================
// 06. 데이터베이스 조회
// ========================================

async function loadData() {

    const [
        studentsResult,
        teamsResult,
        attendanceResult,
        gamesResult,
        resultsResult,
        participantsResult,
        rankingResult,
        teamStats,
        teamAttendance,
        pollsResult
    ] = await Promise.all([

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
            .select('day,student_id,status')
            .eq('day', today()),

        supabase
            .from('games')
            .select('*')
            .order('day', { ascending: false })
            .order('id', { ascending: false }),

        supabase
            .from('game_results')
            .select('*'),

        supabase
            .from('game_participants')
            .select('game_id,student_id'),

        supabase.rpc('leaderboard'),

        getTeamStatistics(),

        getTeamAttendance(today()),

        supabase
            .from('polls')
            .select('id,kind,team_id,game_id,open,winner')
            .eq('kind', 'mvp')
            .eq('open', false)

    ]);

    const next = {
        students: unwrap(studentsResult),
        teams: unwrap(teamsResult),
        attendance: unwrap(attendanceResult),
        games: unwrap(gamesResult),
        results: unwrap(resultsResult),
        participants: unwrap(participantsResult),
        ranking: unwrap(rankingResult),
        teamStats,
        teamAttendance,
        polls: unwrap(pollsResult)
    };

    const previousRunningId = state.runningGame?.id;

    Object.assign(state, next);

    state.runningGame = state.games.find(
        g => g.status === 'running'
    ) ?? null;

    if (!sameId(
        previousRunningId,
        state.runningGame?.id
    )) {
        restoreScores();
    }

}


// ========================================
// 07. 출석 현황 표시
// ========================================

function renderAttendance() {

    const presentCount = state.students.filter(
        s => isAtSchool(s.id)
    ).length;

    setText('presentCount', presentCount);

    setText(
        'studentCount',
        state.students.length
    );

    $('attendanceGrid').innerHTML =

        state.students.map(student => {

            const status = attendanceStatus(student.id);

            return `

                <button
                    class="attendance-student ${status}"
                    data-student="${student.id}">

                    <span class="attendance-number">

                        ${studentNumber(student.id)}

                    </span>

                    <span class="attendance-name">

                        ${esc(student.name)}

                    </span>

                    <span class="attendance-status">

                        ${ATTENDANCE_LABELS[status]}

                    </span>

                </button>

            `;

        }).join('');

}


// ========================================
// 08. 팀별 출석률
// ========================================

function renderTeamAttendance() {

    $('teamAttendanceGrid').innerHTML =

        state.teams.map(team => {

            const members = state.students.filter(
                s => sameId(s.team_id, team.id)
            );

            const attended = members.filter(
                s => [
                    'present',
                    'late',
                    'early',
                    'late_early'
                ].includes(attendanceStatus(s.id))
            ).length;

            const current = members.filter(
                s => isAtSchool(s.id)
            ).length;

            const rate = members.length

                ? Math.round(
                    attended / members.length * 100
                )

                : 0;

            return `

                <div class="team-attendance-card"
                     style="--team:${teamColor(team.id)}">

                    <div class="team-attendance-name">

                        ${esc(team.name)}

                    </div>

                    <div class="team-attendance-value">

                        ${attended} / ${members.length}

                    </div>

                    <div class="progress">

                        <div style="
                            width:${rate}%;
                            height:100%;
                            background:${teamColor(team.id)};
                            border-radius:inherit;
                        "></div>

                    </div>

                    <div class="team-attendance-rate">

                        출석률 ${rate}%

                    </div>

                    <div class="team-attendance-rate">

                        현재 교실 ${current}명

                    </div>

                </div>

            `;

        }).join('');

}


// ========================================
// 09. 출석 상태 선택
// ========================================

function canDisplayAttendance() {

    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Seoul',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23'
    }).formatToParts(new Date());

    const hour = Number(
        parts.find(p => p.type === 'hour').value
    );

    const minute = Number(
        parts.find(p => p.type === 'minute').value
    );

    const total = hour * 60 + minute;

    return total >= 360 && total < 501;

}

function openAttendance(studentId) {

    const student = getStudent(studentId);

    if (!student) return;

    if (!isAdmin() && !canDisplayAttendance()) {

        toast(
            '전자칠판 출석 가능 시간은 ' +
            '06:00~08:21입니다.'
        );

        return;

    }

    state.selectedStudent = student;

    const current = attendanceStatus(student.id);

    setText(
        'attendanceDialogName',
        `${studentNumber(student.id)} ${student.name}`
    );

    setText(
        'attendanceDialogCurrent',
        `현재 상태: ${ATTENDANCE_LABELS[current]}`
    );

    const allowed = {
        unchecked: ['present'],
        present: ['unchecked'],
        late: [],
        early: [],
        late_early: [],
        absent: []
    };

    document.querySelectorAll('[data-attendance]')
        .forEach(button => {

            const status = button.dataset.attendance;

            button.hidden = !isAdmin() &&
                !['present', 'unchecked'].includes(status);

            button.disabled = !isAdmin() &&
                !allowed[current]?.includes(status);

        });

    dialogError('attendanceDialogError');

    openDialog('attendanceDialog');

}


// ========================================
// 10. 출석 저장
// ========================================

async function saveAttendance(status) {

    const student = state.selectedStudent;

    if (!student) return;

    const current = attendanceStatus(student.id);

    if (!isAdmin() && !canDisplayAttendance()) {

        dialogError(
            'attendanceDialogError',
            '전자칠판 출석 가능 시간이 아닙니다.'
        );

        return;

    }

    const allowed = {
        unchecked: ['present'],
        present: ['unchecked'],
        late: [],
        early: [],
        late_early: [],
        absent: []
    };

    if (
        !isAdmin() &&
        !allowed[current]?.includes(status)
    ) {

        dialogError(
            'attendanceDialogError',
            '이 상태는 관리자만 변경할 수 있습니다.'
        );

        return;

    }

    const message = status === 'unchecked'

        ? `${student.name} 학생의 출석 기록을 취소할까요?`

        : `${student.name} 학생을 ` +
          `${ATTENDANCE_LABELS[status]} 처리할까요?`;

    if (!confirm(message)) return;

    const buttons = document.querySelectorAll(
        '[data-attendance]'
    );

    buttons.forEach(b => b.disabled = true);

    try {

        const { error } = await supabase.rpc(
            'set_attendance',
            {
                p_student: student.id,
                p_status: status,
                p_day: today()
            }
        );

        if (error) throw error;

        closeDialog('attendanceDialog');

        toast(

            status === 'unchecked'

                ? `${student.name} · 출석 취소 완료`

                : `${student.name} · ` +
                  `${ATTENDANCE_LABELS[status]} 처리 완료`

        );

        await refresh();

    } catch (error) {

        buttons.forEach(button => {

            button.disabled = !isAdmin() && (

                !canDisplayAttendance() ||

                !allowed[current]?.includes(
                    button.dataset.attendance
                )

            );

        });

        dialogError(
            'attendanceDialogError',
            error.message ?? '출석 처리에 실패했습니다.'
        );

    }

}

// ========================================
// 11. 오늘의 게임 목록
// ========================================

function renderTodayGames() {

    const games = state.games.filter(
        g => g.day === today()
    );

    setText(
        'todayGameCount',
        `${games.length}개`
    );

    $('todayGameList').innerHTML =

        games.length

        ? games.map(game => `

            <div class="today-game-card">

                <div>

                    <small>

                        ${game.kind === 'cleaning'

                            ? '청소 게임'

                            : '포인트 게임'}

                        ·

                        ${esc(
                            CATEGORY_LABELS[game.category]
                            ?? ''
                        )}

                    </small>

                    <h3>${esc(game.title)}</h3>

                    <span class="badge">

                        ${esc(GAME_STATUS[game.status])}

                    </span>

                </div>

                <div class="row wrap">

                    <button
                        data-action="slides"
                        data-game="${esc(game.id)}">

                        설명 보기

                    </button>

                    ${game.status === 'planned' ? `

                        <button
                            class="primary"
                            data-action="start"
                            data-game="${esc(game.id)}">

                            게임 시작

                        </button>

                    ` : ''}

                    ${game.status === 'running' ? `

                        <button
                            class="success"
                            data-go="game">

                            진행 화면

                        </button>

                    ` : ''}

                    ${game.status === 'finished' ? `

                        <button
                            data-action="result"
                            data-game="${esc(game.id)}">

                            결과 보기

                        </button>

                    ` : ''}

                </div>

            </div>

        `).join('')

        : empty('예정된 게임이 없습니다.');

}


// ========================================
// 12. 게임 참여자 자동 선택
// ========================================

function selectPresentStudents() {

    state.selectedParticipants = new Set(

        state.students

            .filter(s => isAtSchool(s.id))

            .map(s => s.id)

    );

    renderParticipantSelection();

}

function openStartGame(gameId) {

    const game = getGame(gameId);

    if (!game || game.status !== 'planned') {

        toast('시작할 수 없는 게임입니다.');

        return;

    }

    if (state.runningGame) {

        toast('현재 진행 중인 게임을 먼저 종료하세요.');

        return;

    }

    if (game.day !== today()) {

        toast('오늘 예정된 게임만 시작할 수 있습니다.');

        return;

    }

    state.selectedGame = game;

    setText('startGameTitle', game.title);

    dialogError('startGameError');

    selectPresentStudents();

    openDialog('startGameDialog');

}

function renderParticipantSelection() {

    // 출석 상태가 바뀐 학생은 선택에서 제외한다.

    state.selectedParticipants = new Set(

        [...state.selectedParticipants].filter(
            id => isAtSchool(id)
        )

    );

    $('participantSelectionGrid').innerHTML =

        state.students.map(student => {

            const selected =
                state.selectedParticipants.has(student.id);

            const eligible = isAtSchool(student.id);

            return `

                <button
                    class="selection-student
                    ${selected ? 'selected' : ''}"

                    data-participant="${student.id}"

                    ${eligible ? '' : 'disabled'}>

                    <small>

                        ${studentNumber(student.id)}

                    </small>

                    <strong>

                        ${esc(student.name)}

                    </strong>

                    <small>

                        ${selected

                            ? '✓ 참여'

                            : ATTENDANCE_LABELS[
                                attendanceStatus(student.id)
                            ]}

                    </small>

                </button>

            `;

        }).join('');

    setText(
        'selectedParticipantCount',
        state.selectedParticipants.size
    );

}


// ========================================
// 13. 게임 시작 확정
// ========================================

async function startGame() {

    const game = state.selectedGame;

    if (!game) return;

    dialogError('startGameError');

    if (!state.selectedParticipants.size) {

        dialogError(
            'startGameError',
            '최소 1명의 참여자가 필요합니다.'
        );

        return;

    }

    if (!confirm(
        `${state.selectedParticipants.size}명으로 ` +
        '게임을 시작할까요?'
    )) return;

    await runButton(
        $('confirmStartGameButton'),

        async () => {

            try {

                // 최신 출석 및 진행 상태 재확인

                await loadData();

                if (state.runningGame) {

                    throw new Error(
                        '이미 진행 중인 게임이 있습니다.'
                    );

                }

                const ids = [
                    ...state.selectedParticipants
                ];

                if (ids.some(id => !isAtSchool(id))) {

                    renderParticipantSelection();

                    throw new Error(
                        '출석 상태가 변경되었습니다. ' +
                        '참여자를 다시 확인해주세요.'
                    );

                }

                const { error } = await supabase.rpc(
                    'start_game',
                    {
                        p_game: game.id,
                        p_students: ids
                    }
                );

                if (error) throw error;

                closeDialog('startGameDialog');

                await refresh();

                showPage('game');

                toast('게임을 시작합니다.');

            } catch (error) {

                dialogError(
                    'startGameError',
                    error.message ?? '게임 시작 실패'
                );

            }

        }
    );

}


// ========================================
// 14. 슬라이드 게임 선택
// ========================================

function renderSlideGameSelect() {

    const previous = state.slideGame;

    $('slideGameSelect').innerHTML = `

        <option value="">

            게임을 선택하세요.

        </option>

        ${state.games.map(game => `

            <option value="${esc(game.id)}">

                ${esc(formatDate(game.day))}

                ·

                ${esc(game.title)}

            </option>

        `).join('')}

    `;

    if (previous && getGame(previous)) {

        $('slideGameSelect').value = previous;

    }

}

function selectSlideGame(gameId) {

    state.slideGame = gameId || null;
    state.slideIndex = 0;

    $('slideGameSelect').value = gameId ?? '';

    renderSlide();

}

function getSlides(game) {

    if (!game) return [];

    if (Array.isArray(game.slides)) {
        return game.slides;
    }

    if (Array.isArray(game.slides?.slides)) {
        return game.slides.slides;
    }

    return [];

}


// ========================================
// 15. 슬라이드 안전한 스타일 처리
// ========================================

function safeColor(value, fallback) {

    const color = String(value ?? '');

    return /^#[0-9a-f]{3,8}$/i.test(color)

        ? color

        : fallback;

}

function clamp(value, min, max, fallback = min) {

    const n = Number(value);

    return Number.isFinite(n)

        ? Math.min(max, Math.max(min, n))

        : fallback;

}

function safeImageUrl(value) {

    try {

        const url = new URL(value);

        const projectOrigin = new URL(
            supabase.supabaseUrl
        ).origin;

        if (
            url.protocol === 'https:' &&
            url.origin === projectOrigin &&
            url.pathname.startsWith('/storage/v1/')
        ) {

            return url.href;

        }

    } catch {}

    return null;

}


// ========================================
// 16. 슬라이드 요소 생성
// ========================================

function createSlideElement(element) {

    const node = document.createElement('div');

    node.className = 'slide-element';

    const x = clamp(element.x, 0, 100, 0);
    const y = clamp(element.y, 0, 100, 0);

    const width = clamp(
        element.width, 1, 100, 30
    );

    const height = clamp(
        element.height, 1, 100, 20
    );

    node.style.left = `${x}%`;
    node.style.top = `${y}%`;
    node.style.width = `${width}%`;
    node.style.height = `${height}%`;

    node.style.zIndex = String(
        clamp(element.zIndex, 0, 999, 1)
    );

    node.style.transform = `rotate(${
        clamp(element.rotation, -360, 360, 0)
    }deg)`;

    if (element.type === 'text') {

        node.textContent = element.text ?? '';

        node.style.color = safeColor(
            element.color,
            '#ffffff'
        );

        const size = clamp(
            element.fontSize, 10, 200, 36
        );

        // 1280px 기준 글자 크기를
        // 실제 슬라이드 너비에 비례하여 적용

        node.style.fontSize = `${size / 12.8}cqw`;

        node.style.fontWeight =

            element.bold ? '800' : '400';

        node.style.fontStyle =

            element.italic ? 'italic' : 'normal';

        node.style.textAlign =

            ['left', 'center', 'right'].includes(
                element.align
            )

                ? element.align

                : 'left';

        node.style.whiteSpace = 'pre-wrap';

        node.style.overflowWrap = 'anywhere';

        node.style.lineHeight = '1.3';

    }

    if (element.type === 'image') {

        const url = safeImageUrl(element.src);

        if (url) {

            const img = document.createElement('img');

            img.src = url;
            img.alt = element.alt ?? '';
            img.draggable = false;

            img.style.objectFit =

                element.fit === 'cover'

                    ? 'cover'

                    : 'contain';

            node.append(img);

        }

    }

    if (element.type === 'shape') {

        node.style.background = safeColor(
            element.fill,
            '#819bff'
        );

        node.style.borderRadius =

            element.shape === 'circle'

                ? '50%'

                : element.shape === 'rounded'

                    ? '12px'

                    : '0';

        if (element.shape === 'triangle') {

            node.style.clipPath =
                'polygon(50% 0%, 0% 100%, 100% 100%)';

        }

        if (element.shape === 'line') {

            node.style.height = '0';

            node.style.borderTop =

                `${clamp(
                    element.strokeWidth, 1, 20, 3
                )}px solid ` +

                safeColor(element.fill, '#ffffff');

        }

    }

    if (element.type === 'timer') {

        createSlideTimer(node, element);

    }

    return node;

}


// ========================================
// 17. 슬라이드 내 타이머
// ========================================

function createSlideTimer(node, element) {

    const duration = Math.floor(
        clamp(element.seconds, 1, 36000, 60)
    );

    let remaining = duration;
    let deadline = null;
    let interval = null;

    node.style.display = 'flex';
    node.style.flexDirection = 'column';
    node.style.alignItems = 'center';
    node.style.justifyContent = 'center';

    const display = document.createElement('strong');

    display.style.fontSize = '5cqw';

    display.style.color = safeColor(
        element.color,
        '#ffffff'
    );

    const controls = document.createElement('div');

    controls.style.display = 'flex';
    controls.style.gap = '8px';

    const start = document.createElement('button');
    const reset = document.createElement('button');

    start.textContent = '시작';
    reset.textContent = '초기화';

    function update() {

        const minutes = Math.floor(remaining / 60);

        const seconds = remaining % 60;

        display.textContent =

            `${String(minutes).padStart(2, '0')}:` +

            `${String(seconds).padStart(2, '0')}`;

    }

    function stop() {

        clearInterval(interval);

        interval = null;

        start.textContent =

            remaining === duration ? '시작' : '계속';

    }

    start.addEventListener('click', () => {

        if (interval) {

            remaining = Math.max(
                0,
                Math.ceil(
                    (deadline - Date.now()) / 1000
                )
            );

            stop();

            update();

            return;

        }

        if (remaining <= 0) {
            remaining = duration;
        }

        deadline = Date.now() + remaining * 1000;

        start.textContent = '일시정지';

        interval = setInterval(() => {

            remaining = Math.max(
                0,
                Math.ceil(
                    (deadline - Date.now()) / 1000
                )
            );

            update();

            if (remaining <= 0) {

                stop();

                start.textContent = '다시 시작';

                toast('시간 종료!');

            }

        }, 100);

    });

    reset.addEventListener('click', () => {

        stop();

        remaining = duration;

        start.textContent = '시작';

        update();

    });

    controls.append(start, reset);

    node.append(display, controls);

    activeSlideTimers.push(stop);

    update();

}

function stopSlideTimers() {

    activeSlideTimers.forEach(stop => stop());

    activeSlideTimers = [];

}


// ========================================
// 18. 슬라이드 재생
// ========================================

function renderSlide() {

    stopSlideTimers();

    const game = getGame(state.slideGame);

    const slides = getSlides(game);

    const stage = $('slideStage');

    stage.replaceChildren();

    if (!slides.length) {

        stage.innerHTML = `

            <div class="slide-empty">

                <h2>게임 설명</h2>

                <p>등록된 슬라이드가 없습니다.</p>

            </div>

        `;

        stage.style.background = '#161c28';

        setText('slideCounter', '0 / 0');

    } else {

        state.slideIndex = Math.max(

            0,

            Math.min(
                state.slideIndex,
                slides.length - 1
            )

        );

        const slide = slides[state.slideIndex];

        stage.style.background = safeColor(
            slide.background,
            '#161c28'
        );

        const elements = Array.isArray(slide.elements)

            ? slide.elements

            : [];

        elements.forEach(element => {

            stage.append(
                createSlideElement(element)
            );

        });

        setText(
            'slideCounter',
            `${state.slideIndex + 1} / ${slides.length}`
        );

    }

    $('previousSlideButton').disabled =

        state.slideIndex <= 0;

    $('nextSlideButton').disabled =

        !slides.length ||

        state.slideIndex >= slides.length - 1;

    $('slideStartGameButton').disabled =

        !game ||

        game.status !== 'planned' ||

        game.day !== today() ||

        !!state.runningGame;

}

function moveSlide(direction) {

    const slides = getSlides(
        getGame(state.slideGame)
    );

    if (!slides.length) return;

    state.slideIndex = Math.max(

        0,

        Math.min(
            slides.length - 1,
            state.slideIndex + direction
        )

    );

    renderSlide();

}


// ========================================
// 19. 경기 점수판 임시 저장
// ========================================

function scoreStorageKey() {

    return state.runningGame

        ? `class3-match-score-${state.runningGame.id}`

        : null;

}

function restoreScores() {

    state.scores = {
        1: 0,
        2: 0,
        3: 0,
        4: 0
    };

    const key = scoreStorageKey();

    if (!key) return;

    try {

        const saved = JSON.parse(
            localStorage.getItem(key) ?? '{}'
        );

        for (let id = 1; id <= 4; id++) {

            state.scores[id] = Math.max(

                0,

                Math.floor(
                    Number(saved[id]) || 0
                )

            );

        }

    } catch {}

}

function saveScores() {

    const key = scoreStorageKey();

    if (!key) return;

    try {

        localStorage.setItem(
            key,
            JSON.stringify(state.scores)
        );

    } catch {}

}


// ========================================
// 20. 경기 점수판 표시
// ========================================

function renderScoreboard() {

    $('gameScoreboard').innerHTML =

        state.teams.map(team => `

            <div class="score-card"
                 style="--team:${teamColor(team.id)}">

                <div class="score-team-name">

                    ${esc(team.name)}

                </div>

                <div class="score-value">

                    ${formatNumber(state.scores[team.id])}

                </div>

                <div class="score-controls">

                    <button
                        data-score-team="${team.id}"
                        data-score-change="-1">

                        −1

                    </button>

                    <button
                        data-score-team="${team.id}"
                        data-score-change="1">

                        +1

                    </button>

                    <button
                        data-score-team="${team.id}"
                        data-score-change="5">

                        +5

                    </button>

                </div>

            </div>

        `).join('');

}

function changeScore(teamId, amount) {

    if (!state.runningGame) return;

    state.scores[teamId] = Math.max(

        0,

        number(state.scores[teamId]) + amount

    );

    saveScores();

    renderScoreboard();

}

function resetScores() {

    if (!confirm(
        '현재 경기의 임시 점수를 초기화할까요?'
    )) return;

    for (let id = 1; id <= 4; id++) {

        state.scores[id] = 0;

    }

    saveScores();

    renderScoreboard();

}


// ========================================
// 21. 진행 중인 게임 표시
// ========================================

function renderRunningGame() {

    const game = state.runningGame;

    $('noRunningGame').hidden = !!game;

    $('runningGameContent').hidden = !game;

    if (!game) return;

    setText('runningGameTitle', game.title);

    setText(
        'runningGameKind',

        game.kind === 'cleaning'

            ? '청소 게임'

            : '포인트 게임'
    );

    const ids = new Set(

        state.participants

            .filter(p => sameId(p.game_id, game.id))

            .map(p => p.student_id)

    );

    setText(
        'runningParticipantCount',
        `참여 인원 ${ids.size}명`
    );

    $('finishGameButton').hidden = !isAdmin();

    $('gamePermissionNotice').hidden = isAdmin();

    $('participantTeamGrid').innerHTML =

        state.teams.map(team => {

            const members = state.students.filter(

                s => sameId(s.team_id, team.id) &&

                    ids.has(s.id)

            );

            return `

                <div class="participant-team"
                     style="--team:${teamColor(team.id)}">

                    <h3 style="
                        color:${teamColor(team.id)}
                    ">

                        ${esc(team.name)}

                        · ${members.length}명

                    </h3>

                    <div style="margin-top:10px">

                        ${members.length

                            ? members.map(s => `

                                <div class="participant-name">

                                    ${studentNumber(s.id)}

                                    ${esc(s.name)}

                                </div>

                            `).join('')

                            : empty('참여자 없음')}

                    </div>

                </div>

            `;

        }).join('');

    renderScoreboard();

}


// ========================================
// 22. 순위 및 포인트 계산
// ========================================

function calculateRankPoints(ranks, kind) {

    if (ranks.length !== 4) {

        throw new Error(
            '4개 팀의 순위를 입력해야 합니다.'
        );

    }

    if (ranks.some(r =>

        !Number.isInteger(r) ||
        r < 1 ||
        r > 4

    )) {

        throw new Error('잘못된 순위입니다.');

    }

    const sorted = [...ranks].sort(
        (a, b) => a - b
    );

    const key = sorted.join(',');

    const rules = {

        '1,2,3,4': {
            1: 100,
            2: 50,
            3: 25,
            4: 10
        },

        '1,1,3,4': {
            1: 75,
            3: 25,
            4: 10
        },

        '1,2,2,4': {
            1: 100,
            2: 35,
            4: 10
        },

        '1,2,3,3': {
            1: 100,
            2: 50,
            3: 20
        },

        '1,1,3,3': {
            1: 75,
            3: 20
        }

    };

    if (!rules[key]) {

        throw new Error(
            '순위가 올바르지 않거나 ' +
            '3개 팀 이상이 동점입니다. ' +
            '추가 경기를 진행해주세요.'
        );

    }

    if (kind === 'cleaning') {

        const last = Math.max(...ranks);

        const lastCount = ranks.filter(
            r => r === last
        ).length;

        if (lastCount > 1) {

            throw new Error(
                '청소 담당 팀을 결정하기 위해 ' +
                '최하위 동점 팀의 추가 경기가 필요합니다.'
            );

        }

        return ranks.map(() => 0);

    }

    return ranks.map(rank => rules[key][rank]);

}


// ========================================
// 23. 경기 종료 및 순위 입력
// ========================================

function openFinishGame() {

    if (!isAdmin()) {

        toast('관리자만 결과를 확정할 수 있습니다.');

        return;

    }

    if (!state.runningGame) return;

    const game = state.runningGame;

    setText('finishGameTitle', game.title);

    state.ranks = {
        1: 1,
        2: 2,
        3: 3,
        4: 4
    };

    $('rankInputList').innerHTML =

        state.teams.map(team => `

            <div class="row between">

                <strong style="
                    color:${teamColor(team.id)}
                ">

                    ${esc(team.name)}

                </strong>

                <select
                    data-rank-team="${team.id}"
                    style="width:130px">

                    ${[1, 2, 3, 4].map(rank => `

                        <option value="${rank}"

                            ${rank === state.ranks[team.id]

                                ? 'selected'

                                : ''}>

                            ${rank}위

                        </option>

                    `).join('')}

                </select>

            </div>

        `).join('');

    dialogError('finishGameError');

    renderRankPreview();

    openDialog('finishGameDialog');

}

function renderRankPreview() {

    if (!state.runningGame) return;

    const ranks = [1, 2, 3, 4].map(
        id => state.ranks[id]
    );

    try {

        const points = calculateRankPoints(
            ranks,
            state.runningGame.kind
        );

        $('rankPointsPreview').innerHTML =

            state.teams.map(team => `

                <div class="row between"
                     style="padding:8px 0">

                    <strong style="
                        color:${teamColor(team.id)}
                    ">

                        ${esc(team.name)}

                    </strong>

                    <span>

                        ${state.ranks[team.id]}위

                        ·

                        ${points[team.id - 1]} P

                    </span>

                </div>

            `).join('');

        $('confirmFinishGameButton').disabled = false;

        dialogError('finishGameError');

    } catch (error) {

        $('rankPointsPreview').textContent =
            error.message;

        $('confirmFinishGameButton').disabled = true;

    }

}


// ========================================
// 24. 최종 결과 저장
// ========================================

async function finishGame() {

    if (!isAdmin() || !state.runningGame) return;

    const game = state.runningGame;

    const ranks = [1, 2, 3, 4].map(
        id => state.ranks[id]
    );

    try {

        calculateRankPoints(ranks, game.kind);

    } catch (error) {

        dialogError(
            'finishGameError',
            error.message
        );

        return;

    }

    if (!confirm(

        '최종 경기 결과를 확정할까요?\n' +

        '참여 학생에게 포인트가 지급됩니다.'

    )) return;

    await runButton(

        $('confirmFinishGameButton'),

        async () => {

            try {

                const { error } = await supabase.rpc(
                    'finalize_game',
                    {
                        p_game: game.id,
                        p_ranks: ranks
                    }
                );

                if (error) throw error;

                try {

                    localStorage.removeItem(
                        `class3-match-score-${game.id}`
                    );

                } catch {}

                closeDialog('finishGameDialog');

                state.resultGame = game.id;

                await refresh();

                showPage('results');

                toast('경기 결과가 확정되었습니다.');

                // 포인트 게임 종료 후 MVP 투표 생성

                if (game.kind === 'point') {

                    const { error: pollError } =
                        await supabase.rpc(
                            'create_mvp_polls',
                            {
                                p_game: game.id
                            }
                        );

                    if (pollError) {

                        toast(
                            '경기 결과는 저장되었습니다. ' +
                            'MVP 투표는 관리자 화면에서 ' +
                            '별도로 시작해주세요.'
                        );

                    } else {

                        toast(
                            '결과 확정 및 MVP 투표 시작'
                        );

                    }

                    await refresh();

                }

            } catch (error) {

                dialogError(
                    'finishGameError',
                    error.message ?? '결과 확정 실패'
                );

            }

        }

    );

}


// ========================================
// 25. 완료된 게임 선택
// ========================================

function renderResultGameSelect() {

    const games = state.games.filter(
        g => g.status === 'finished'
    );

    $('resultGameSelect').innerHTML = `

        <option value="">

            완료된 게임을 선택하세요.

        </option>

        ${games.map(game => `

            <option value="${esc(game.id)}">

                ${formatDate(game.day)}

                ·

                ${esc(game.title)}

            </option>

        `).join('')}

    `;

    if (!games.some(
        g => sameId(g.id, state.resultGame)
    )) {

        state.resultGame = games[0]?.id ?? null;

    }

    $('resultGameSelect').value =
        state.resultGame ?? '';

}


// ========================================
// 26. 경기 결과 발표
// ========================================

function renderResults() {

    const game = getGame(state.resultGame);

    const results = game

        ? state.results

            .filter(r => sameId(r.game_id, game.id))

            .sort((a, b) => a.rank - b.rank)

        : [];

    const available = !!game && results.length > 0;

    $('noGameResults').hidden = available;

    $('gameResultContent').hidden = !available;

    if (!available) return;

    setText('resultGameTitle', game.title);

    setText(
        'resultGameDate',
        formatDate(game.day)
    );

    $('resultGrid').innerHTML =

        results.map(result => `

            <div class="result-card
                ${number(result.rank) === 1
                    ? 'first'
                    : ''}"

                style="--team:${
                    teamColor(result.team_id)
                }">

                <div class="result-rank">

                    ${esc(result.rank)}위

                </div>

                <div class="result-team">

                    ${esc(teamName(result.team_id))}

                </div>

                <div class="result-points">

                    ${game.kind === 'cleaning'

                        ? '—'

                        : `${formatNumber(result.points)} P`}

                </div>

            </div>

        `).join('');

    const cleaning = game.kind === 'cleaning';

    $('cleaningResultPanel').hidden = !cleaning;

    if (cleaning) {

        const lastRank = Math.max(
            ...results.map(r => number(r.rank))
        );

        const lastTeams = results.filter(
            r => number(r.rank) === lastRank
        );

        setText(
            'cleaningTeamName',

            lastTeams.map(
                r => teamName(r.team_id)
            ).join(', ')
        );

    }

    const mvps = state.polls.filter(

        p => p.kind === 'mvp' &&

            !p.open &&

            p.winner != null &&

            sameId(p.game_id, game.id)

    );

    $('mvpResultPanel').hidden = !mvps.length;

    $('mvpResultGrid').innerHTML =

        mvps.map(poll => {

            const student = getStudent(poll.winner);

            return `

                <div class="result-card"
                     style="--team:${
                         teamColor(poll.team_id)
                     }">

                    <div class="result-team">

                        ${esc(teamName(poll.team_id))}

                    </div>

                    <div class="result-mvp">

                        ★ MVP

                    </div>

                    <h2 style="margin-top:12px">

                        ${esc(student?.name ?? '학생')}

                    </h2>

                    <div class="result-points">

                        +30 P

                    </div>

                </div>

            `;

        }).join('');

}


// ========================================
// 27. 개인 TOP 5 및 팀 순위
// ========================================

function renderRanking() {

    const ranking = [...state.ranking]

        .sort((a, b) =>

            number(a.rank) - number(b.rank) ||

            number(a.student_id) -
            number(b.student_id)

        )

        .filter(r => number(r.rank) <= 5)

        .slice(0, 5);

    $('publicLeaderboard').innerHTML =

        ranking.length

        ? ranking.map(row => `

            <div class="leaderboard-row
                ${number(row.rank) === 1
                    ? 'first'
                    : ''}">

                <div class="leaderboard-rank">

                    ${esc(row.rank)}위

                </div>

                <div class="leaderboard-name">

                    ${studentNumber(row.student_id)}

                    ${esc(row.name)}

                </div>

                <div class="leaderboard-points">

                    ${formatNumber(row.points)} P

                </div>

            </div>

        `).join('')

        : empty('순위 정보가 없습니다.');

    renderTeamRanking();

}

function renderTeamRanking() {

    const mode = $('teamRankingMode').value;

    const allowed = [
        'game_points',
        'member_points',
        'wins'
    ];

    if (!allowed.includes(mode)) return;

    const teams = [...state.teamStats].sort(

        (a, b) =>

            number(b[mode]) - number(a[mode]) ||

            number(a.team_id) - number(b.team_id)

    );

    let previousValue = null;
    let rank = 0;

    $('teamRankingGrid').innerHTML =

        teams.map((team, index) => {

            const value = number(team[mode]);

            if (
                index === 0 ||
                value !== previousValue
            ) {

                rank = index + 1;

            }

            previousValue = value;

            return `

                <div class="result-card"
                     style="--team:${
                         teamColor(team.team_id)
                     }">

                    <div class="result-rank">

                        ${rank}위

                    </div>

                    <div class="result-team">

                        ${esc(team.team_name)}

                    </div>

                    <div class="result-points">

                        ${formatNumber(value)}

                        ${mode === 'wins' ? '회' : 'P'}

                    </div>

                </div>

            `;

        }).join('');

}


// ========================================
// 28. 게임 도구 연결
// ========================================

function openTool(tool) {

    const allowed = [

        'wheel',
        'box',
        'paper',
        'timer',
        'stopwatch',
        'scoreboard'

    ];

    if (!allowed.includes(tool)) return;

    const url = new URL(
        './tools.html',
        window.location.href
    );

    url.searchParams.set('tool', tool);

    if (state.runningGame) {

        url.searchParams.set(
            'game',
            state.runningGame.id
        );

    }

    window.location.href = url.href;

}


// ========================================
// 29. 전체화면
// ========================================

async function toggleFullscreen(element) {

    try {

        if (document.fullscreenElement) {

            await document.exitFullscreen();

        } else {

            if (!element.requestFullscreen) {

                toast(
                    '이 브라우저는 전체화면을 지원하지 않습니다.'
                );

                return;

            }

            await element.requestFullscreen();

        }

    } catch {

        toast('전체화면을 실행할 수 없습니다.');

    }

}


// ========================================
// 30. 전체 화면 갱신
// ========================================

function renderAll() {

    renderAttendance();

    renderTeamAttendance();

    renderTodayGames();

    renderSlideGameSelect();

    renderRunningGame();

    renderResultGameSelect();

    renderResults();

    renderRanking();

    // 자동 갱신으로 재생 중인 슬라이드
    // 및 타이머가 초기화되지 않도록 한다.

    if (state.page !== 'slides') {

        $('slideStartGameButton').disabled = true;

    } else {

        const game = getGame(state.slideGame);

        $('slideStartGameButton').disabled =

            !game ||

            game.status !== 'planned' ||

            game.day !== today() ||

            !!state.runningGame;

    }

    if (!$('startGameDialog').hidden) {

        renderParticipantSelection();

    }

}

async function refresh() {

    if (state.loading) {

        state.pendingRefresh = true;

        return;

    }

    state.loading = true;

    clearError();

    try {

        await loadData();

        renderAll();

    } catch (error) {

        console.error(error);

        showError(
            '데이터를 불러오지 못했습니다. ' +
            '연결 상태를 확인해주세요.'
        );

    } finally {

        state.loading = false;

        if (state.pendingRefresh) {

            state.pendingRefresh = false;

            scheduleRefresh();

        }

    }

}

function scheduleRefresh() {

    clearTimeout(refreshTimer);

    refreshTimer = setTimeout(
        refresh,
        350
    );

}


// ========================================
// 31. 실시간 동기화
// ========================================

function setConnection(connected) {

    $('connectionDot').classList.toggle(
        'connected',
        connected
    );

    $('connectionDot').classList.toggle(
        'disconnected',
        !connected
    );

    setText(

        'connectionStatus',

        connected

            ? '실시간 연결됨'

            : '실시간 연결 확인 필요'

    );

}

function subscribeRealtime() {

    if (realtimeChannel) {

        supabase.removeChannel(realtimeChannel);

    }

    realtimeChannel = supabase.channel(
        'class3-public-display'
    );

    const tables = [

        'students',

        'teams',

        'attendance',

        'games',

        'game_results',

        'game_participants',

        'point_transactions',

        'polls',

        'votes',

        'settings'

    ];

    tables.forEach(table => {

        realtimeChannel.on(

            'postgres_changes',

            {
                event: '*',
                schema: 'public',
                table
            },

            () => scheduleRefresh()

        );

    });

    realtimeChannel.subscribe(status => {

        setConnection(status === 'SUBSCRIBED');

        if (status === 'SUBSCRIBED') {

            scheduleRefresh();

        }

    });

}


// ========================================
// 32. 버튼 이벤트
// ========================================

function bindEvents() {

    document.addEventListener('click', event => {

        const button = event.target.closest('button');

        if (!button || button.disabled) return;

        if (button.dataset.page) {

            showPage(button.dataset.page);

        }

        if (button.dataset.go) {

            showPage(button.dataset.go);

        }

        if (button.dataset.close) {

            closeDialog(button.dataset.close);

        }

        if (button.dataset.student) {

            openAttendance(
                Number(button.dataset.student)
            );

        }

        if (button.dataset.attendance) {

            saveAttendance(
                button.dataset.attendance
            );

        }

        if (button.dataset.participant) {

            const id = Number(
                button.dataset.participant
            );

            if (!isAtSchool(id)) return;

            if (state.selectedParticipants.has(id)) {

                state.selectedParticipants.delete(id);

            } else {

                state.selectedParticipants.add(id);

            }

            renderParticipantSelection();

        }

        if (button.dataset.action === 'slides') {

            selectSlideGame(button.dataset.game);

            showPage('slides');

        }

        if (button.dataset.action === 'start') {

            openStartGame(button.dataset.game);

        }

        if (button.dataset.action === 'result') {

            state.resultGame = button.dataset.game;

            $('resultGameSelect').value =
                state.resultGame;

            showPage('results');

        }

        if (button.dataset.scoreTeam) {

            changeScore(

                Number(button.dataset.scoreTeam),

                Number(button.dataset.scoreChange)

            );

        }

        if (button.dataset.tool) {

            openTool(button.dataset.tool);

        }

    });

    $('selectPresentButton').addEventListener(

        'click',

        selectPresentStudents

    );

    $('clearParticipantsButton').addEventListener(

        'click',

        () => {

            state.selectedParticipants.clear();

            renderParticipantSelection();

        }

    );

    $('confirmStartGameButton').addEventListener(

        'click',

        startGame

    );

    $('slideGameSelect').addEventListener(

        'change',

        event => selectSlideGame(event.target.value)

    );

    $('previousSlideButton').addEventListener(

        'click',

        () => moveSlide(-1)

    );

    $('nextSlideButton').addEventListener(

        'click',

        () => moveSlide(1)

    );

    $('slideStartGameButton').addEventListener(

        'click',

        () => openStartGame(state.slideGame)

    );

    $('slideFullscreenButton').addEventListener(

        'click',

        () => toggleFullscreen($('slideStage'))

    );

    $('fullscreenButton').addEventListener(

        'click',

        () => toggleFullscreen(
            document.documentElement
        )

    );

    $('resetScoresButton').addEventListener(

        'click',

        resetScores

    );

    $('finishGameButton').addEventListener(

        'click',

        openFinishGame

    );

    $('rankInputList').addEventListener(

        'change',

        event => {

            const id = Number(
                event.target.dataset.rankTeam
            );

            if (!id) return;

            state.ranks[id] = Number(
                event.target.value
            );

            renderRankPreview();

        }

    );

    $('confirmFinishGameButton').addEventListener(

        'click',

        finishGame

    );

    $('resultGameSelect').addEventListener(

        'change',

        event => {

            state.resultGame = event.target.value;

            renderResults();

        }

    );

    $('teamRankingMode').addEventListener(

        'change',

        renderTeamRanking

    );

    $('refreshButton').addEventListener(

        'click',

        refresh

    );

    $('resultRefreshButton').addEventListener(

        'click',

        refresh

    );

    $('adminButton').addEventListener(

        'click',

        () => {

            if (isAdmin()) {

                window.location.href = './admin.html';

            }

        }

    );

    $('logoutButton').addEventListener(

        'click',

        async () => {

            if (!confirm('로그아웃할까요?')) return;

            try {

                await logout();

            } catch {

                toast('로그아웃에 실패했습니다.');

            }

        }

    );

    document.addEventListener('keydown', event => {

        if (state.page !== 'slides') return;

        if (
            ['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON']
                .includes(event.target.tagName)
        ) return;

        if (event.key === 'ArrowLeft') {

            event.preventDefault();

            moveSlide(-1);

        }

        if (event.key === 'ArrowRight') {

            event.preventDefault();

            moveSlide(1);

        }

    });

    window.addEventListener(

        'online',

        scheduleRefresh

    );

    window.addEventListener(

        'offline',

        () => setConnection(false)

    );

    document.addEventListener(

        'visibilitychange',

        () => {

            if (!document.hidden) {

                scheduleRefresh();

            }

        }

    );

}


// ========================================
// 33. 공용 화면 시작
// ========================================

async function initialize() {

    try {

        await requireRole(['display', 'admin']);

        const profile = await getProfile();

        if (
            !profile ||
            !['display', 'admin'].includes(profile.role)
        ) {

            window.location.replace('./index.html');

            return;

        }

        state.profile = profile;

        $('adminButton').hidden = !isAdmin();

        bindEvents();

        updateClock();

        await loadData();

        restoreScores();

        renderAll();

        $('loadingScreen').hidden = true;

        $('displayApp').hidden = false;

        subscribeRealtime();

        setInterval(updateClock, 1000);

        setInterval(() => {

            if (!document.hidden) {

                scheduleRefresh();

            }

        }, 15000);

        supabase.auth.onAuthStateChange(event => {

            if (event === 'SIGNED_OUT') {

                window.location.replace(
                    './index.html'
                );

            }

        });

    } catch (error) {

        console.error(error);

        setText(

            'loadingMessage',

            '공용 화면을 불러오지 못했습니다.'

        );

        const spinner = document.querySelector(
            '.loading-spinner'
        );

        if (spinner) spinner.hidden = true;

        const retry = document.createElement('button');

        retry.textContent = '다시 시도';

        retry.addEventListener(

            'click',

            () => window.location.reload()

        );

        const back = document.createElement('button');

        back.textContent = '로그인 화면으로';

        back.addEventListener(

            'click',

            () => window.location.replace(
                './index.html'
            )

        );

        $('loadingScreen').append(retry, back);

    }

}

initialize();


// ========================================
// 전자칠판 실시간 투표 참여 현황
// ========================================

let displayPollBusy = false;

let displayPolls = [];

let displayServerOffset = 0;


function getDisplayPollPanel() {

    let panel = document.getElementById(
        'livePollPanel'
    );

    if (panel) return panel;

    panel = document.createElement('section');

    panel.id = 'livePollPanel';

    panel.hidden = true;

    panel.style.cssText = `

        position:fixed;
        inset:8%;
        z-index:900;
        padding:28px;
        overflow:auto;
        background:#111827;
        color:#ffffff;
        border:2px solid #475569;
        border-radius:20px;
        box-shadow:0 0 0 100vmax #0009;

    `;

    document.body.appendChild(panel);

    return panel;

}


async function syncDisplayPolls() {

    if (
        !state.profile ||
        displayPollBusy ||
        document.hidden
    ) return;

    displayPollBusy = true;

    try {

        const { data, error } =
            await supabase.rpc(
                'get_poll_progress'
            );

        if (error) throw error;

        displayServerOffset =

            Date.parse(data.server_time) -
            Date.now();

        displayPolls = data.polls ?? [];

        renderDisplayPolls();

    } catch (error) {

        console.error(
            '투표 현황 조회 오류',
            error
        );

    } finally {

        displayPollBusy = false;

    }

}


function renderDisplayPolls() {

    const panel = getDisplayPollPanel();

    panel.hidden = !displayPolls.length;

    if (!displayPolls.length) return;

    panel.innerHTML = `

        <h1 style="text-align:center;
                   font-size:36px">

            실시간 투표 현황

        </h1>

        <div style="

            display:grid;
            grid-template-columns:
                repeat(2,minmax(0,1fr));
            gap:20px;
            margin-top:24px;

        ">

            ${displayPolls.map(poll => {

                const students =
                    poll.students ?? [];

                const completed = students.filter(
                    s => s.voted
                ).length;

                return `

                    <div style="

                        background:#1e293b;
                        padding:20px;
                        border-radius:14px;

                    ">

                        <h2>

                            ${esc(poll.team_name)}

                            ·

                            ${poll.kind === 'leader'
                                ? '팀장'
                                : 'MVP'}

                        </h2>

                        <div style="

                            display:flex;
                            justify-content:space-between;
                            margin:14px 0;
                            font-size:24px;

                        ">

                            <strong
                                data-display-countdown=
                                    "${poll.poll_id}">

                                ${poll.round_number}차 투표

                            </strong>

                            <strong>

                                ${completed}
                                /
                                ${students.length}

                            </strong>

                        </div>

                        <div style="

                            display:grid;
                            grid-template-columns:
                                repeat(4,minmax(0,1fr));
                            gap:10px;

                        ">

                            ${students.map(s => `

                                <div style="

                                    padding:14px 5px;
                                    border-radius:10px;
                                    text-align:center;
                                    background:${
                                        s.voted
                                            ? '#166534'
                                            : '#374151'
                                    };

                                ">

                                    <strong>

                                        ${String(
                                            s.student_id
                                        ).padStart(2,'0')}

                                        ${esc(
                                            s.student_name
                                        )}

                                    </strong>

                                    <div style="
                                        margin-top:8px;
                                        font-size:13px">

                                        ${s.voted

                                            ? '투표 완료'

                                            : '미투표'}

                                    </div>

                                </div>

                            `).join('')}

                        </div>

                    </div>

                `;

            }).join('')}

        </div>

        <p style="

            text-align:center;
            margin-top:24px;
            color:#94a3b8;

        ">

            개인 화면에서 투표해주세요.

        </p>

    `;

    updateDisplayPollTimers();

}


function updateDisplayPollTimers() {

    document.querySelectorAll(

        '[data-display-countdown]'

    ).forEach(element => {

        const poll = displayPolls.find(p =>

            String(p.poll_id) ===

            element.dataset.displayCountdown

        );

        if (!poll) return;

        if (poll.needs_restart) {

            element.textContent =
                '재투표 대기';

            return;

        }

        const remaining = Math.max(

            0,

            Math.ceil(

                (
                    Date.parse(poll.ends_at) -
                    Date.now() -
                    displayServerOffset
                ) / 1000

            )

        );

        element.textContent = remaining > 0

            ? `${poll.round_number}차 · ${remaining}초`

            : '집계 중...';

        element.style.color = remaining <= 5

            ? '#f87171'

            : '#fbbf24';

    });

}


setInterval(syncDisplayPolls, 1000);

setInterval(updateDisplayPollTimers, 250);


/* ========================================
   만국기 게임 연동
======================================== */

(() => {

    let flagAccessLoading = false;

    async function updateFlagGameLink() {

        if (flagAccessLoading) return;

        flagAccessLoading = true;

        try {

            const { data, error } =
                await supabase.rpc('flag_access');

            if (error || !data) return;

            const role = data.role;

            let anchor;

            if (role === 'admin') {

                anchor = document.getElementById(
                    'gameAdminList'
                );

            } else if (role === 'display') {

                anchor = document.getElementById(
                    'runningGameContent'
                );

            } else {

                anchor = document.getElementById(
                    'todayGames'
                );

            }

            if (!anchor) return;

            let panel = document.getElementById(
                'flagGameLinkPanel'
            );

            if (!panel) {

                panel = document.createElement('div');

                panel.id = 'flagGameLinkPanel';

                panel.style.cssText = `
                    padding:16px;
                    margin:12px 0;
                    border:1px solid #475569;
                    border-radius:14px;
                    background:#172033;
                    color:#f8fafc;
                `;

                anchor.before(panel);

            }

            const canJoin = data.can_join;
            const canReview = data.can_review;

            let buttonText;
            let message;
            let enabled = false;

            if (canJoin) {

                enabled = true;

                buttonText = role === 'student'
                    ? '게임 참여'
                    : '만국기 실행';

                message = '게임 진행 중';

            } else if (canReview) {

                enabled = true;

                buttonText = '문제 및 답지 확인';

                message = '게임 종료 · 참여 불가';

            } else {

                buttonText = role === 'student'
                    ? '참여 불가'
                    : '실행 불가';

                message =
                    data.game_status === 'running'
                    && !data.eligible

                    ? '이번 게임 참가 대상이 아닙니다.'

                    : '진행 중인 만국기 게임이 없습니다.';

            }

            const signature = JSON.stringify([
                buttonText,
                message,
                enabled
            ]);

            if (
                panel.dataset.signature === signature
            ) return;

            panel.dataset.signature = signature;

            panel.innerHTML = `
                <div style="
                    font-size:18px;
                    font-weight:bold;
                    margin-bottom:8px;
                ">
                    만국기 기억력 게임
                </div>

                <div style="
                    font-size:13px;
                    color:#94a3b8;
                    margin-bottom:12px;
                ">
                    ${message}
                </div>

                <button
                    type="button"
                    id="flagGameOpenButton"
                    ${enabled ? '' : 'disabled'}
                    style="
                        width:100%;
                        padding:13px;
                        border:0;
                        border-radius:10px;
                        font-size:16px;
                        font-weight:bold;
                        color:white;
                        background:${
                            enabled
                            ? '#2563eb'
                            : '#475569'
                        };
                        opacity:${
                            enabled ? '1' : '.6'
                        };
                    "
                >
                    ${buttonText}
                </button>
            `;

            const button = document.getElementById(
                'flagGameOpenButton'
            );

            if (enabled) {

                button.addEventListener(
                    'click',
                    () => {
                        location.href = 'flags.html';
                    }
                );

            }

        } catch (error) {

            console.error(
                '만국기 연동 오류:',
                error
            );

        } finally {

            flagAccessLoading = false;

        }

    }

    setTimeout(updateFlagGameLink, 1000);

    setInterval(updateFlagGameLink, 2000);

})();

/* 08:21 이후 지각 처리 */

function updateAttendanceTime() {

    if (!state.profile) return;
    if (isAdmin()) return;

    const dialog = $('attendanceDialog');

    if (!dialog || dialog.hidden) return;
    if (!state.selectedStudent) return;

    const time = new Intl.DateTimeFormat(
        'en-GB',
        {
            timeZone: 'Asia/Seoul',
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23'
        }
    ).format(new Date());

    const current = attendanceStatus(
        state.selectedStudent.id
    );

    const presentButton = document.querySelector(
        '[data-attendance="present"]'
    );

    const lateButton = document.querySelector(
        '[data-attendance="late"]'
    );

    if (presentButton) {

        presentButton.disabled = !(
            current === 'unchecked' &&
            time >= '06:00' &&
            time < '08:21'
        );

    }

    if (lateButton) {

        lateButton.disabled = !(
            current === 'unchecked' &&
            time >= '08:21'
        );

    }

}

setInterval(updateAttendanceTime, 200);

/* 08:21 이후 지각 처리 허용 */

function refreshAttendanceButtons() {

    const dialog = $('attendanceDialog');

    if (!dialog || dialog.hidden) return;
    if (!state.selectedStudent) return;
    if (isAdmin()) return;

    const time = new Intl.DateTimeFormat(
        'en-GB',
        {
            timeZone: 'Asia/Seoul',
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23'
        }
    ).format(new Date());

    const current = attendanceStatus(
        state.selectedStudent.id
    );

    const allowed = [];

    if (time >= '06:00' && time < '08:21') {

        if (current === 'unchecked') {
            allowed.push('present');
        }

        if (current === 'present') {
            allowed.push('unchecked');
        }

    }

    if (time >= '08:21') {

        if (current === 'unchecked') {
            allowed.push('late');
        }

        if (current === 'late') {
            allowed.push('unchecked');
        }

    }

    document.querySelectorAll('[data-attendance]')
        .forEach(button => {

            button.disabled = !allowed.includes(
                button.dataset.attendance
            );

        });

}

setInterval(refreshAttendanceButtons, 300);
