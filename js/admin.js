import { supabase } from './config.js';

import {
    requireRole,
    getProfile,
    logout,
    changePassword
} from './auth.js';

import {
    ABILITIES,
    TEAM_COLORS,
    loadTeamData,
    balanceTeams,
    summarizeTeams,
    swapStudents,
    confirmTeams,
    createLeaderPolls,
    getTeamStatistics
} from './teams.js';


// ========================================
// 01. 기본 설정
// ========================================

const $ = id => document.getElementById(id);

const state = {
    profile: null,
    page: 'home',

    students: [],
    teams: [],
    stats: [],
    ranking: [],
    attendance: [],
    todayAttendance: [],
    games: [],
    results: [],
    participants: [],
    polls: [],
    votes: [],
    transactions: [],
    lotteries: [],
    teamStats: [],
    categories: [],
    settings: null,

    proposedTeams: null,
    balanceError: null,
    swapTarget: null,

    selectedStudent: null,
    selectedGame: null,
    selectedPoll: null,
    selectedTransaction: null,
    selectedLottery: null,

    selectedParticipants: new Set(),

    ranks: {
        1: 1,
        2: 2,
        3: 3,
        4: 4
    },

    pointLimit: 50,
    loading: false,
    pendingRefresh: false
};

let realtimeChannel = null;
let refreshTimer = null;
let toastTimer = null;

const PAGE_TITLES = {
    home: '관리자 대시보드',
    students: '학생 관리',
    teams: '팀 관리',
    attendance: '출석 관리',
    games: '게임 관리',
    points: '포인트 관리',
    votes: '투표 관리',
    lottery: '뽑기 관리',
    season: '시즌 관리',
    more: '더보기'
};

const ATTENDANCE_LABELS = {
    present: '출석',
    late: '지각',
    early: '조퇴',
    late_early: '지각 및 조퇴',
    absent: '결석',
    unchecked: '미확인'
};

const CATEGORY_LABELS = {
    fitness: '체력',
    intelligence: '지력',
    art: '예술감각',
    trend: '트렌드'
};

const GAME_STATUS = {
    planned: '진행 예정',
    running: '진행 중',
    finished: '진행 완료'
};

const POINT_SOURCES = {
    attendance: '출석',
    game: '게임',
    mvp: 'MVP',
    teacher: '관리자 지급 및 차감'
};

const ABILITY_INPUTS = {
    fitness: 'editFitness',
    intelligence: 'editIntelligence',
    extroversion: 'editExtroversion',
    art: 'editArt',
    trend: 'editTrend',
    attendance: 'editAttendanceAbility'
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

function num(value) {
    return Number(value ?? 0);
}

function fmt(value) {
    return num(value).toLocaleString('ko-KR');
}

function signed(value) {
    return `${num(value) > 0 ? '+' : ''}${fmt(value)}`;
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

function formatDateTime(value) {

    if (!value) return '';

    return new Intl.DateTimeFormat('ko-KR', {
        timeZone: 'Asia/Seoul',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
    }).format(new Date(value));

}

function setText(id, value) {

    if ($(id)) {
        $(id).textContent = value;
    }

}

function unwrap(result) {

    if (result.error) {
        throw new Error(result.error.message);
    }

    return result.data;

}

async function rpc(name, args = {}) {

    return unwrap(
        await supabase.rpc(name, args)
    );

}

function empty(message) {
    return `<p class="empty">${esc(message)}</p>`;
}

function getStudent(id) {

    return state.students.find(
        s => sameId(s.id, id)
    );

}

function getTeam(id) {

    return state.teams.find(
        t => sameId(t.id, id)
    );

}

function getGame(id) {

    return state.games.find(
        g => sameId(g.id, id)
    );

}

function getPoll(id) {

    return state.polls.find(
        p => sameId(p.id, id)
    );

}

function studentName(id) {

    const student = getStudent(id);

    return student

        ? `${studentNumber(student.id)} ${student.name}`

        : '알 수 없는 학생';

}

function teamName(id) {

    return getTeam(id)?.name ?? '미편성';

}

function teamColor(id) {

    return TEAM_COLORS[id] ?? '#929eb3';

}

function studentRanking(id) {

    return state.ranking.find(
        r => sameId(r.student_id, id)
    ) ?? {};

}

function studentPoints(id) {

    return num(studentRanking(id).points);

}

function studentMvp(id) {

    return num(studentRanking(id).mvp_count);

}

function studentStats(id) {

    return state.stats.find(
        s => sameId(s.student_id, id)
    ) ?? {};

}

function abilityTotal(id) {

    const stats = studentStats(id);

    return ABILITIES.reduce(

        (sum, ability) =>
            sum + num(stats[ability.key]),

        0

    );

}

function attendanceStatus(id, records = state.attendance) {

    return records.find(
        a => sameId(a.student_id, id)
    )?.status ?? 'unchecked';

}

function isAtSchool(id) {

    return ['present', 'late'].includes(

        attendanceStatus(id, state.todayAttendance)

    );

}


// ========================================
// 03. 알림 및 오류 처리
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

    $('globalError').hidden = true;

}

function formError(id, message = '') {

    setText(id, message);

    $(id).hidden = !message;

}

function openDialog(id) {

    $(id).hidden = false;

}

function closeDialog(id) {

    $(id).hidden = true;

}

async function runButton(id, action, errorId = null) {

    const button = $(id);

    if (!button || button.disabled) return;

    button.disabled = true;

    if (errorId) formError(errorId);

    try {

        await action();

    } catch (error) {

        console.error(error);

        const message =
            error.message ?? '작업에 실패했습니다.';

        if (errorId) {

            formError(errorId, message);

        } else {

            showError(message);

        }

    } finally {

        button.disabled = false;

    }

}


// ========================================
// 04. 화면 전환
// ========================================

function showPage(page) {

    if (!$(`page-${page}`)) return;

    state.page = page;

    document.querySelectorAll('.admin-page')
        .forEach(element => {

            element.classList.toggle(

                'active',

                element.id === `page-${page}`

            );

        });

    const bottomPage = [

        'home',
        'students',
        'games',
        'points'

    ].includes(page) ? page : 'more';

    document.querySelectorAll('.admin-nav-button')
        .forEach(button => {

            button.classList.toggle(

                'active',

                button.dataset.page === bottomPage

            );

        });

    setText('pageTitle', PAGE_TITLES[page]);

    window.scrollTo(0, 0);

    renderCurrentPage();

}


// ========================================
// 05. 데이터베이스 조회
// ========================================

async function loadData() {

    const responses = await Promise.all([

        supabase
            .from('students')
            .select('*')
            .order('id'),

        supabase
            .from('teams')
            .select('*')
            .order('id'),

        supabase
            .from('student_stats')
            .select('*'),

        supabase.rpc('leaderboard'),

        supabase
            .from('attendance')
            .select('*')
            .eq('day', $('attendanceDate').value || today()),

        supabase
            .from('attendance')
            .select('*')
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
            .select('*'),

        supabase
            .from('polls')
            .select('*')
            .order('id', { ascending: false }),

        supabase
            .from('votes')
            .select('*'),

        supabase
            .from('draw_sessions')
            .select('*')
            .eq('kind', 'paper')
            .order('id', { ascending: false }),

        supabase
            .from('settings')
            .select('*')
            .eq('id', 1)
            .single(),

        supabase.rpc('recommend_categories')

    ]);

    const keys = [

        'students',
        'teams',
        'stats',
        'ranking',
        'attendance',
        'todayAttendance',
        'games',
        'results',
        'participants',
        'polls',
        'votes',
        'lotteries',
        'settings',
        'categories'

    ];

    const next = {};

    responses.forEach((result, index) => {

        next[keys[index]] = unwrap(result);

    });

    next.teamStats = await getTeamStatistics();

    Object.assign(state, next);

    if (state.settings?.teams_locked) {

        state.proposedTeams = null;
        state.swapTarget = null;

    }

}

async function loadPointHistory() {

    let query = supabase

        .from('point_transactions')

        .select('*')

        .order('created_at', { ascending: false })

        .order('id', { ascending: false })

        .limit(state.pointLimit);

    const student = $('pointHistoryStudent').value;

    const source = $('pointHistorySource').value;

    if (student && student !== 'all') {

        query = query.eq('student_id', Number(student));

    }

    if (source && source !== 'all') {

        query = query.eq('source', source);

    }

    state.transactions = unwrap(await query) ?? [];

    renderPointHistory();

}


// ========================================
// 06. 선택 목록 구성
// ========================================

function replaceOptions(id, options, fallback) {

    const select = $(id);

    const previous = select.value;

    select.innerHTML = options.map(option => `

        <option value="${esc(option.value)}">

            ${esc(option.label)}

        </option>

    `).join('');

    if (options.some(o => sameId(o.value, previous))) {

        select.value = previous;

    } else {

        select.value = fallback;

    }

}

function renderSelectOptions() {

    const teamOptions = state.teams.map(team => ({

        value: team.id,

        label: team.name

    }));

    replaceOptions(

        'studentTeamFilter',

        [

            { value: 'all', label: '전체 팀' },

            { value: 'unassigned', label: '미편성 학생' },

            ...teamOptions

        ],

        'all'

    );

    replaceOptions(

        'attendanceTeamFilter',

        [

            { value: 'all', label: '전체 팀' },

            ...teamOptions

        ],

        'all'

    );

    const studentOptions = state.students.map(student => ({

        value: student.id,

        label: studentName(student.id)

    }));

    replaceOptions(

        'pointStudentSelect',

        [

            { value: '', label: '학생을 선택하세요.' },

            ...studentOptions

        ],

        ''

    );

    replaceOptions(

        'pointHistoryStudent',

        [

            { value: 'all', label: '전체 학생' },

            ...studentOptions

        ],

        'all'

    );

    replaceOptions(

        'mvpGameSelect',

        [

            {

                value: '',

                label: '완료된 포인트 게임 선택'

            },

            ...state.games

                .filter(g =>

                    g.status === 'finished' &&

                    g.kind === 'point'

                )

                .map(g => ({

                    value: g.id,

                    label: `${formatDate(g.day)} · ${g.title}`

                }))

        ],

        ''

    );

}


// ========================================
// 07. 관리자 대시보드
// ========================================

function renderDashboard() {

    const attended = state.todayAttendance.filter(

        a => [

            'present',
            'late',
            'early',
            'late_early'

        ].includes(a.status)

    ).length;

    const total = state.students.length;

    const rate = total

        ? Math.round(attended / total * 100)

        : 0;

    setText(

        'dashboardAttendance',

        `${attended} / ${total}명`

    );

    setText(

        'dashboardAttendanceDetail',

        `출석률 ${rate}%`

    );

    const games = state.games.filter(

        g => g.day === today()

    );

    const finished = games.filter(

        g => g.status === 'finished'

    ).length;

    setText('dashboardGames', `${games.length}개`);

    setText(

        'dashboardGamesDetail',

        `완료 ${finished}개`

    );

    setText(

        'dashboardPolls',

        `${state.polls.filter(p => p.open).length}개`

    );

    const end = state.settings?.season_end;

    if (end) {

        const remaining = Math.round(

            (Date.parse(end) - Date.parse(today()))

            / 86400000

        );

        setText(

            'dashboardSeason',

            remaining > 0

                ? `D-${remaining}`

                : remaining === 0

                    ? 'D-DAY'

                    : `D+${Math.abs(remaining)}`

        );

        setText(

            'dashboardSeasonDate',

            formatDate(end)

        );

    }

    const running = state.games.find(

        g => g.status === 'running'

    );

    $('dashboardRunningGame').hidden = !running;

    if (running) {

        setText(

            'dashboardRunningTitle',

            running.title

        );

    }

}


// ========================================
// 08. 학생 목록
// ========================================

function renderStudents() {

    const search = $('studentSearch').value

        .trim()

        .toLowerCase();

    const filter = $('studentTeamFilter').value;

    const sort = $('studentSort').value;

    let students = state.students.filter(student => {

        const text =

            `${studentNumber(student.id)} ` +

            `${student.name}`;

        if (!text.toLowerCase().includes(search)) {

            return false;

        }

        if (filter === 'unassigned') {

            return student.team_id == null;

        }

        if (filter !== 'all') {

            return sameId(student.team_id, filter);

        }

        return true;

    });

    students.sort((a, b) => {

        if (sort === 'points') {

            return studentPoints(b.id) -

                studentPoints(a.id) || a.id - b.id;

        }

        if (sort === 'mvp') {

            return studentMvp(b.id) -

                studentMvp(a.id) || a.id - b.id;

        }

        if (sort === 'ability') {

            return abilityTotal(b.id) -

                abilityTotal(a.id) || a.id - b.id;

        }

        return a.id - b.id;

    });

    setText('studentCount', `${students.length}명`);

    $('studentAdminList').innerHTML = students.length

        ? students.map(student => `

            <div class="student-admin-card"
                 style="--team:${teamColor(student.team_id)}">

                <div class="student-avatar">

                    ${studentNumber(student.id)}

                </div>

                <div class="student-admin-info">

                    <div class="student-admin-name">

                        ${esc(student.name)}

                    </div>

                    <div class="student-admin-team">

                        ${esc(teamName(student.team_id))}

                        · MVP ${studentMvp(student.id)}회

                    </div>

                </div>

                <div class="student-admin-points">

                    ${fmt(studentPoints(student.id))} P

                </div>

                <button data-edit-student="${student.id}">

                    상세

                </button>

            </div>

        `).join('')

        : empty('검색 결과가 없습니다.');

}


// ========================================
// 09. 학생 상세 정보
// ========================================

function openStudent(id) {

    const student = getStudent(id);

    if (!student) return;

    state.selectedStudent = student.id;

    const stats = studentStats(student.id);

    setText(

        'studentDialogTitle',

        `${studentName(student.id)} 학생`

    );

    $('editStudentId').value =
        studentNumber(student.id);

    $('editStudentName').value = student.name;

    $('editStudentTeam').value =
        teamName(student.team_id);

    setText(

        'studentDetailPoints',

        `${fmt(studentPoints(student.id))} P`

    );

    setText(

        'studentDetailMvp',

        `${studentMvp(student.id)}회`

    );

    Object.entries(ABILITY_INPUTS)

        .forEach(([key, input]) => {

            $(input).value = num(stats[key]);

        });

    formError('studentDialogError');

    openDialog('studentDialog');

}

async function saveStudent() {

    await runButton(

        'saveStudentButton',

        async () => {

            const id = state.selectedStudent;

            const name = $('editStudentName').value.trim();

            if (!name || name.length > 30) {

                throw new Error('학생 이름을 확인하세요.');

            }

            const stats = {

                student_id: id

            };

            Object.entries(ABILITY_INPUTS)

                .forEach(([key, input]) => {

                    const raw = $(input).value;

                    const value = Number(raw);

                    if (

                        raw === '' ||

                        !Number.isInteger(value) ||

                        value < 0 ||

                        value > 10

                    ) {

                        throw new Error(

                            '능력치는 0~10 사이의 정수여야 합니다.'

                        );

                    }

                    stats[key] = value;

                });

            const values = ABILITIES.map(

                a => stats[a.key]

            );

            const allZero = values.every(v => v === 0);

            const allValid = values.every(v => v >= 1);

            if (!allZero && !allValid) {

                throw new Error(

                    '미응답 학생은 전체 0점, ' +

                    '응답 학생은 모두 1~10점이어야 합니다.'

                );

            }

            unwrap(

                await supabase

                    .from('students')

                    .update({ name })

                    .eq('id', id)

            );

            unwrap(

                await supabase

                    .from('student_stats')

                    .upsert(stats, {

                        onConflict: 'student_id'

                    })

            );

            if (!state.settings?.teams_locked) {

                state.proposedTeams = null;

            }

            closeDialog('studentDialog');

            await refresh();

            toast('학생 정보를 저장했습니다.');

        },

        'studentDialogError'

    );

}


// ========================================
// 10. 팀 자동 편성
// ========================================

async function generateTeams(buttonId) {

    await runButton(buttonId, async () => {

        if (state.settings?.teams_locked) {

            throw new Error('이미 확정된 팀입니다.');

        }

        const button = $(buttonId);

        const originalText = button.textContent;

        button.textContent = '팀 편성 계산 중...';

        try {

            const data = await loadTeamData();

            if (data.locked) {

                throw new Error('이미 확정된 팀입니다.');

            }

            // 버튼 상태를 먼저 화면에 표시한다.

            await new Promise(resolve =>

                setTimeout(resolve, 30)

            );

            const result = await balanceTeams(

                data.students

            );

            state.proposedTeams = result.students;

            state.balanceError = result.balanceError;

            state.swapTarget = null;

            renderTeams();

            toast('자동 팀 편성이 완료되었습니다.');

        } finally {

            button.textContent = originalText;

        }

    });

}

function renderTeams() {

    const locked = !!state.settings?.teams_locked;

    setText(

        'teamLockStatus',

        locked ? '편성 확정' : '미확정'

    );

    $('teamAssignmentControls').hidden = locked;

    $('teamLockedNotice').hidden = !locked;

    $('regenerateTeamsButton').hidden =

        !state.proposedTeams || locked;

    $('confirmTeamsButton').hidden =

        !state.proposedTeams || locked;

    $('createLeaderPollsButton').disabled = !locked;

    $('voteCreateLeaderButton').disabled = !locked;

    const proposed = state.proposedTeams;

    $('teamAdminGrid').innerHTML = state.teams.map(team => {

        const members = proposed

            ? proposed.filter(

                s => sameId(s.proposed_team, team.id)

            )

            : state.students.filter(

                s => sameId(s.team_id, team.id)

            );

        return `

            <div class="team-admin-card"
                 style="--team:${teamColor(team.id)}">

                <div class="team-admin-title">

                    ${esc(team.name)}

                </div>

                <small>

                    ${members.length} / 7명

                </small>

                ${members.map(student => `

                    <div class="team-admin-member">

                        ${proposed && !locked ? `

                            <button

                                data-swap-student="${student.id}"

                                style="
                                    width:100%;
                                    min-height:36px;
                                    text-align:left;
                                    ${sameId(state.swapTarget, student.id)
                                        ? 'border-color:var(--accent);'
                                        : ''}
                                ">

                                ${esc(studentName(student.id))}

                                ${student.estimated ? ' *' : ''}

                            </button>

                        ` : `

                            ${esc(studentName(student.id))}

                            ${sameId(team.leader, student.id)

                                ? ' · 팀장'

                                : ''}

                        `}

                    </div>

                `).join('')}

                ${members.length === 0

                    ? empty('미편성')

                    : ''}

                <div class="team-admin-total">

                    능력치 원점수 합계:

                    ${members.reduce(

                        (sum, s) => sum + abilityTotal(s.id),

                        0

                    )}

                </div>

            </div>

        `;

    }).join('');

    renderTeamBalance();

}

function renderTeamBalance() {

    const proposed = state.proposedTeams;

    const locked = !!state.settings?.teams_locked;

    $('teamBalancePanel').hidden = !proposed && !locked;

    if (!proposed && !locked) return;

    let summaries;

    if (proposed) {

        summaries = summarizeTeams(proposed);

    } else {

        summaries = state.teams.map(team => {

            const members = state.students.filter(

                s => sameId(s.team_id, team.id)

            );

            return {

                id: team.id,

                averages: ABILITIES.map(ability => {

                    const values = members.map(

                        s => num(

                            studentStats(s.id)[ability.key]

                        )

                    ).filter(v => v > 0);

                    return values.length

                        ? values.reduce((a, b) => a + b, 0)

                            / values.length

                        : 0;

                })

            };

        });

    }

    for (let id = 1; id <= 4; id++) {

        setText(`balanceTeam${id}`, teamName(id));

    }

    $('teamBalanceBody').innerHTML =

        ABILITIES.map((ability, index) => `

            <tr>

                <th>${esc(ability.label)}</th>

                ${[1, 2, 3, 4].map(id => {

                    const team = summaries.find(

                        t => sameId(t.id, id)

                    );

                    const average = Array.isArray(team?.averages)

                        ? team.averages[index]

                        : team?.averages?.[ability.key];

                    return `

                        <td>

                            ${num(average).toFixed(2)}

                        </td>

                    `;

                }).join('')}

            </tr>

        `).join('');

    setText(

        'teamBalanceScore',

        proposed

            ? '미응답 학생의 능력치는 편성 계산에서만 ' +

              '평균값으로 추정합니다. *는 추정 대상입니다. ' +

              '서로 다른 팀의 학생 두 명을 누르면 교환됩니다.'

            : '확정된 팀의 실제 응답자 능력치 평균입니다. ' +

              '미응답 값은 평균 계산에서 제외합니다.'

    );

}

function selectSwapStudent(id) {

    if (

        state.settings?.teams_locked ||

        !state.proposedTeams

    ) return;

    if (state.swapTarget == null) {

        state.swapTarget = id;

        renderTeams();

        toast('교환할 다른 팀 학생을 선택하세요.');

        return;

    }

    if (sameId(state.swapTarget, id)) {

        state.swapTarget = null;

        renderTeams();

        return;

    }

    const first = state.proposedTeams.find(

        s => sameId(s.id, state.swapTarget)

    );

    const second = state.proposedTeams.find(

        s => sameId(s.id, id)

    );

    if (!first || !second) return;

    if (sameId(first.proposed_team, second.proposed_team)) {

        state.swapTarget = id;

        renderTeams();

        toast('다른 팀 학생을 선택하세요.');

        return;

    }

    state.proposedTeams = swapStudents(

        state.proposedTeams,

        state.swapTarget,

        id

    );

    state.swapTarget = null;

    state.balanceError = null;

    renderTeams();

    toast('두 학생의 팀을 교환했습니다.');

}

async function saveTeams() {

    await runButton('confirmTeamsButton', async () => {

        if (!state.proposedTeams) {

            throw new Error('먼저 팀을 편성하세요.');

        }

        if (!confirm(

            '현재 팀 편성을 확정할까요?\n\n' +

            '확정 이후에는 팀을 변경할 수 없습니다.'

        )) return;

        await confirmTeams(state.proposedTeams);

        state.proposedTeams = null;

        state.swapTarget = null;

        await refresh();

        toast('팀 편성이 확정되었습니다.');

    });

}


// ========================================
// 11. 출석 관리
// ========================================

function renderAttendance() {

    const counts = {

        present: 0,
        late: 0,
        early: 0,
        late_early: 0,
        absent: 0,
        unchecked: 0

    };

    state.students.forEach(student => {

        const status = attendanceStatus(student.id);

        counts[status]++;

    });

    setText('attendancePresentCount', counts.present);

    setText('attendanceLateCount', counts.late);

    setText(

        'attendanceEarlyCount',

        counts.early + counts.late_early

    );

    setText('attendanceAbsentCount', counts.absent);

    setText('attendanceUncheckedCount', counts.unchecked);

    const filter = $('attendanceTeamFilter').value;

    const students = state.students.filter(

        s => filter === 'all' ||

            sameId(s.team_id, filter)

    );

    $('attendanceAdminList').innerHTML = students.map(student => {

        const status = attendanceStatus(student.id);

        return `

            <div class="attendance-admin-row"
                 data-attendance-row="${student.id}">

                <div class="admin-list-main">

                    <strong>

                        ${esc(studentName(student.id))}

                    </strong>

                    <div class="admin-list-sub">

                        ${esc(teamName(student.team_id))}

                    </div>

                </div>

                <select

                    data-attendance-student="${student.id}"

                    class="status-${status}">

                    ${Object.entries(ATTENDANCE_LABELS)

                        .map(([key, label]) => `

<option

    value="${key}"

    ${status === key ? 'selected' : ''}>

    ${label}

</option>

                        `).join('')}

                </select>

            </div>

        `;

    }).join('');

}

async function loadAttendance() {

    const day = $('attendanceDate').value;

    if (!day) return;

    const records = unwrap(

        await supabase

            .from('attendance')

            .select('*')

            .eq('day', day)

    );

    // 날짜가 바뀌었다면 이전 요청의 결과를 버린다.

    if ($('attendanceDate').value !== day) return;

    state.attendance = records ?? [];

    renderAttendance();

}

async function changeAttendance(id, status, select) {

    const day = $('attendanceDate').value;

    if (!day) return;

    if (day > today()) {

        toast('미래 날짜의 출석은 처리할 수 없습니다.');

        renderAttendance();

        return;

    }

    select.disabled = true;

    try {

        await rpc('set_attendance', {

            p_student: id,

            p_status: status,

            p_day: day

        });

        await refresh();

        toast(

            `${studentName(id)} · ` +

            `${ATTENDANCE_LABELS[status]} 처리 완료`

        );

    } catch (error) {

        showError(error.message);

        await loadAttendance();

    } finally {

        select.disabled = false;

    }

}

async function bulkAttendance(status, buttonId) {

    await runButton(buttonId, async () => {

        const day = $('attendanceDate').value;

        if (!day || day > today()) {

            throw new Error('출석 날짜를 확인하세요.');

        }

        await loadAttendance();

        const ids = state.students

            .filter(s =>

                attendanceStatus(s.id) === 'unchecked'

            )

            .map(s => s.id);

        if (!ids.length) {

            toast('미확인 학생이 없습니다.');

            return;

        }

        if (!confirm(

            `${formatDate(day)}의 미확인 학생 ` +

            `${ids.length}명을 ` +

            `${ATTENDANCE_LABELS[status]} 처리할까요?`

        )) return;

        let success = 0;

        const failed = [];

        for (const id of ids) {

            try {

                await rpc('set_attendance', {

                    p_student: id,

                    p_status: status,

                    p_day: day

                });

                success++;

            } catch {

                failed.push(studentName(id));

            }

        }

        await refresh();

        toast(`${success}명 처리 완료`);

        if (failed.length) {

            showError(

                '처리 실패: ' + failed.join(', ')

            );

        }

    });

}

async function moveAttendanceDate(amount) {

    const value = $('attendanceDate').value || today();

    const date = new Date(`${value}T00:00:00Z`);

    date.setUTCDate(date.getUTCDate() + amount);

    $('attendanceDate').value =

        date.toISOString().slice(0, 10);

    await loadAttendance();

}


// ========================================
// 12. 게임 카테고리 추천
// ========================================

function renderCategories() {

    const categories = state.categories ?? [];

    const minimum = categories.length

        ? Math.min(...categories.map(c => num(c.played_count)))

        : 0;

    const recommended = categories

        .filter(c => num(c.played_count) === minimum)

        .map(c => CATEGORY_LABELS[c.category] ?? c.category);

    setText(

        'categoryRecommendation',

        recommended.length

            ? `추천 카테고리: ${recommended.join(' · ')}`

            : '카테고리 기록이 없습니다.'

    );

    $('categoryGrid').innerHTML =

        Object.entries(CATEGORY_LABELS).map(([key, label]) => {

            const item = categories.find(

                c => c.category === key

            );

            return `

                <div class="category-card">

                    <div class="category-name">

                        ${label}

                    </div>

                    <div class="category-count">

                        ${num(item?.played_count)}회

                    </div>

                </div>

            `;

        }).join('');

}


// ========================================
// 13. 게임 목록
// ========================================

function renderGames() {

    renderCategories();

    const search = $('gameSearch').value

        .trim()

        .toLowerCase();

    const status = $('gameStatusFilter').value;

    const kind = $('gameKindFilter').value;

    const date = $('gameDateFilter').value;

    const games = state.games.filter(game => {

        if (!game.title.toLowerCase().includes(search)) {

            return false;

        }

        if (status !== 'all' && game.status !== status) {

            return false;

        }

        if (kind !== 'all' && game.kind !== kind) {

            return false;

        }

        if (date && game.day !== date) {

            return false;

        }

        return true;

    });

    $('gameAdminList').innerHTML = games.length

        ? games.map(game => {

            const slides = Array.isArray(game.slides)

                ? game.slides

                : game.slides?.slides ?? [];

            return `

                <div class="game-admin-card">

                    <div class="row between">

                        <div class="game-admin-meta">

                            ${formatDate(game.day)}

                            ·

                            ${game.kind === 'cleaning'

                                ? '청소 게임'

                                : '포인트 게임'}

                        </div>

                        <span class="game-status-badge ${game.status}">

                            ${GAME_STATUS[game.status]}

                        </span>

                    </div>

                    <div class="game-admin-title">

                        ${esc(game.title)}

                    </div>

                    <div class="game-admin-meta">

                        ${esc(CATEGORY_LABELS[game.category] ?? '')}

                        · 슬라이드 ${slides.length}장

                    </div>

                    <div class="admin-actions">

                        ${game.status === 'planned' ? `

                            <button data-edit-game="${game.id}">

                                편집

                            </button>

                            <button

                                class="primary"

                                data-start-game="${game.id}">

                                게임 시작

                            </button>

                            <button

                                class="danger"

                                data-delete-game="${game.id}">

                                삭제

                            </button>

                        ` : ''}

                        ${game.status === 'running' ? `

                            <button id="runningDisplay-${game.id}"

                                    data-open-display="true">

                                진행 화면

                            </button>

                            <button

                                class="primary"

                                data-finish-game="${game.id}">

                                결과 확정

                            </button>

                            <button
    class="danger"
    data-cancel-game="${game.id}">

    시작 취소

</button>

                        ` : ''}

                        ${game.status === 'finished' ? `

                            <button data-game-result="${game.id}">

                                결과 상세

                            </button>

                            <button data-correct-game="${game.id}">

    결과 정정

</button>

                        ` : ''}

                    </div>

                </div>

            `;

        }).join('')

        : empty('등록된 게임이 없습니다.');

}

function openEditor(gameId = null) {

    const url = new URL(

        './editor.html',

        window.location.href

    );

    if (gameId != null) {

        url.searchParams.set('game', gameId);

    }

    window.location.href = url.href;

}

async function deleteGame(id) {

    const game = getGame(id);

    if (!game || game.status !== 'planned') return;

    if (!confirm(

        `"${game.title}" 게임을 삭제할까요?`

    )) return;

    unwrap(

        await supabase

            .from('games')

            .delete()

            .eq('id', id)

            .eq('status', 'planned')

            .select('id')

            .single()

    );

    await refresh();

    toast('게임을 삭제했습니다.');

}


// ========================================
// 14. 게임 참여자 선택
// ========================================

function selectPresentStudents() {

    state.selectedParticipants = new Set(

        state.students

            .filter(s => isAtSchool(s.id))

            .map(s => s.id)

    );

    renderGameParticipants();

}

async function openGameStart(id) {

    await refresh();

    const game = getGame(id);

    if (!game || game.status !== 'planned') {

        throw new Error('시작할 수 없는 게임입니다.');

    }

    if (!state.settings?.teams_locked) {

        throw new Error('먼저 팀 편성을 확정하세요.');

    }

    if (game.day !== today()) {

        throw new Error('오늘 예정된 게임만 시작할 수 있습니다.');

    }

    if (state.games.some(g => g.status === 'running')) {

        throw new Error('진행 중인 게임을 먼저 종료하세요.');

    }

    state.selectedGame = game.id;

    setText('gameStartTitle', game.title);

    formError('gameStartError');

    selectPresentStudents();

    openDialog('gameStartDialog');

}

function renderGameParticipants() {

    state.selectedParticipants = new Set(

        [...state.selectedParticipants]

            .filter(id => isAtSchool(id))

    );

    setText(

        'gameStartParticipantCount',

        state.selectedParticipants.size

    );

    $('gameStartSelectionGrid').innerHTML =

        state.students.map(student => {

            const selected = state.selectedParticipants

                .has(student.id);

            const eligible = isAtSchool(student.id);

            return `

                <button

                    class="admin-selection-student
                        ${selected ? 'selected' : ''}"

                    data-game-participant="${student.id}"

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

                                attendanceStatus(

                                    student.id,

                                    state.todayAttendance

                                )

                            ]}

                    </small>

                </button>

            `;

        }).join('');

}

async function startGame() {

    await runButton(

        'gameStartConfirmButton',

        async () => {

            const game = getGame(state.selectedGame);

            if (!game) {

                throw new Error('게임을 찾을 수 없습니다.');

            }

            const ids = [...state.selectedParticipants];

            if (!ids.length) {

                throw new Error('참여자가 없습니다.');

            }

            if (!confirm(

                `${ids.length}명의 참여자로 ` +

                '게임을 시작할까요?'

            )) return;

            await loadData();

            if (state.games.some(g => g.status === 'running')) {

                throw new Error('이미 진행 중인 게임이 있습니다.');

            }

            if (ids.some(id => !isAtSchool(id))) {

                renderGameParticipants();

                throw new Error(

                    '출석 상태가 변경되었습니다. ' +

                    '참여자를 다시 확인하세요.'

                );

            }

            await rpc('start_game', {

                p_game: game.id,

                p_students: ids

            });

            closeDialog('gameStartDialog');

            await refresh();

            toast('게임을 시작했습니다.');

        },

        'gameStartError'

    );

}


// ========================================
// 15. 게임 순위별 포인트
// ========================================

function calculateRankPoints(ranks, kind) {

    if (

        ranks.length !== 4 ||

        ranks.some(r =>

            !Number.isInteger(r) || r < 1 || r > 4

        )

    ) {

        throw new Error('순위 입력을 확인하세요.');

    }

    const key = [...ranks]

        .sort((a, b) => a - b)

        .join(',');

    const rules = {

        '1,2,3,4': {

            1: 100, 2: 50, 3: 25, 4: 10

        },

        '1,1,3,4': {

            1: 75, 3: 25, 4: 10

        },

        '1,2,2,4': {

            1: 100, 2: 35, 4: 10

        },

        '1,2,3,3': {

            1: 100, 2: 50, 3: 20

        },

        '1,1,3,3': {

            1: 75, 3: 20

        }

    };

    if (!rules[key]) {

        throw new Error(

            '올바른 순위를 입력하세요. ' +

            '3개 팀 이상 동점이면 추가 경기가 필요합니다.'

        );

    }

    if (kind === 'cleaning') {

        const last = Math.max(...ranks);

        if (ranks.filter(r => r === last).length > 1) {

            throw new Error(

                '최하위 동점 팀의 추가 경기가 필요합니다.'

            );

        }

        return [0, 0, 0, 0];

    }

    return ranks.map(rank => rules[key][rank]);

}

async function cancelGame(id) {

    const game = getGame(id);

    if (!game || game.status !== 'running') return;

    if (!confirm(
        `${game.title}의 시작을 취소할까요?\n` +
        '참가자 명단이 초기화됩니다.'
    )) return;

    await rpc('cancel_game', {

        p_game: game.id

    });

    await refresh();

    toast('게임 시작을 취소했습니다.');

}

// ========================================
// 16. 게임 결과 입력
// ========================================

function openGameFinish(id) {

    const game = getGame(id);

    if (
    !game ||
    !['running', 'finished'].includes(game.status)
) return;

    state.selectedGame = game.id;

    // 실수로 기본 순위를 확정하지 않도록
    // 모든 팀의 순위를 직접 선택하게 한다.

    state.ranks = {

        1: 0,
        2: 0,
        3: 0,
        4: 0

    };

const correcting = game.status === 'finished';

setText(
    'gameFinishTitle',
    game.title + (correcting ? ' · 결과 정정' : '')
);

$('autoCreateMvpPolls').checked =

    !correcting && game.kind === 'point';

$('autoCreateMvpPolls').disabled =

    correcting || game.kind !== 'point';

    $('gameFinishRankList').innerHTML =

        state.teams.map(team => `

            <div class="row between">

                <strong style="color:${teamColor(team.id)}">

                    ${esc(team.name)}

                </strong>

                <select

                    data-finish-rank="${team.id}"

                    style="width:130px">

                    <option value="0">

                        순위 선택

                    </option>

                    ${[1, 2, 3, 4].map(rank => `

                        <option value="${rank}">

                            ${rank}위

                        </option>

                    `).join('')}

                </select>

            </div>

        `).join('');

    formError('gameFinishError');

    renderRankPreview();

    openDialog('gameFinishDialog');

}

function renderRankPreview() {

    const game = getGame(state.selectedGame);

    if (!game) return;

    const ranks = [1, 2, 3, 4].map(

        id => state.ranks[id]

    );

    try {

        const points = calculateRankPoints(

            ranks,

            game.kind

        );

        $('gameFinishPointsPreview').innerHTML =

            state.teams.map(team => {

                const count = state.participants.filter(p =>

                    sameId(p.game_id, game.id) &&

                    sameId(

                        getStudent(p.student_id)?.team_id,

                        team.id

                    )

                ).length;

                const point = points[team.id - 1];

                return `

                    <div style="padding:10px 0">

                        <div class="row between">

                            <strong>

                                ${esc(team.name)}

                            </strong>

                            <strong>

                                ${state.ranks[team.id]}위

                                · ${point} P

                            </strong>

                        </div>

                        <div class="admin-description">

                            참여 ${count}명

                            · 개인 지급 합계 ${fmt(point * count)} P

                        </div>

                    </div>

                `;

            }).join('');

        $('gameFinishConfirmButton').disabled = false;

    } catch (error) {

        setText(

            'gameFinishPointsPreview',

            error.message

        );

        $('gameFinishConfirmButton').disabled = true;

    }

}

async function finishGame() {

    await runButton(

        'gameFinishConfirmButton',

        async () => {

            const game = getGame(state.selectedGame);

            if (
                !game ||
                !['running', 'finished'].includes(game.status)
            ) {

                throw new Error(
                    '결과를 저장할 수 없는 게임입니다.'
                );

            }

            const correcting =
                game.status === 'finished';

            const ranks = [1, 2, 3, 4].map(

                id => state.ranks[id]

            );

            calculateRankPoints(ranks, game.kind);

            const message = correcting

                ? '게임 결과를 정정할까요?\n' +
                  '기존 순위 포인트가 다시 계산됩니다.\n' +
                  'MVP 포인트는 유지됩니다.'

                : '최종 순위를 확정할까요?\n' +
                  '참여 학생에게 포인트가 지급됩니다.';

            if (!confirm(message)) return;

            await rpc(

                correcting

                    ? 'correct_game_result'

                    : 'finalize_game',

                {

                    p_game: game.id,

                    p_ranks: ranks

                }

            );

            closeDialog('gameFinishDialog');

            let pollFailed = false;

            if (

                !correcting &&

                game.kind === 'point' &&

                $('autoCreateMvpPolls').checked

            ) {

                try {

                    await rpc('create_mvp_polls', {

                        p_game: game.id

                    });

                } catch {

                    pollFailed = true;

                }

            }

            await refresh();

            toast(

                correcting

                    ? '게임 결과를 정정했습니다.'

                    : '게임 결과를 확정했습니다.'

            );

            if (pollFailed) {

                showError(

                    '게임 결과는 저장되었습니다. ' +

                    'MVP 투표는 투표 관리에서 시작하세요.'

                );

            }

        },

        'gameFinishError'

    );

}


// ========================================
// 17. 게임 결과 상세
// ========================================

function openGameResult(id) {

    const game = getGame(id);

    if (!game) return;

    setText('gameResultTitle', game.title);

    const results = state.results

        .filter(r => sameId(r.game_id, id))

        .sort((a, b) => a.rank - b.rank);

    $('gameResultRankList').innerHTML =

        results.map(result => `

            <div class="admin-list-row">

                <strong style="color:${teamColor(result.team_id)}">

                    ${esc(teamName(result.team_id))}

                </strong>

                <strong>

                    ${result.rank}위

                    · ${fmt(result.points)} P

                </strong>

            </div>

        `).join('');

    const participants = state.participants.filter(

        p => sameId(p.game_id, id)

    );

    $('gameResultParticipantList').innerHTML =

        state.teams.map(team => {

            const members = participants.filter(

                p => sameId(

                    getStudent(p.student_id)?.team_id,

                    team.id

                )

            );

            return `

                <div class="panel">

                    <strong style="color:${teamColor(team.id)}">

                        ${esc(team.name)} · ${members.length}명

                    </strong>

                    <p class="admin-description">

                        ${members.map(

                            p => esc(studentName(p.student_id))

                        ).join(' · ') || '참여자 없음'}

                    </p>

                </div>

            `;

        }).join('');

    const mvps = state.polls.filter(p =>

        p.kind === 'mvp' &&

        sameId(p.game_id, id)

    );

    $('gameResultMvpList').innerHTML = mvps.length

        ? mvps.map(poll => `

            <div class="admin-list-row">

                <strong>

                    ${esc(teamName(poll.team_id))}

                </strong>

                <span>

                    ${poll.open

                        ? '투표 진행 중'

                        : esc(studentName(poll.winner))}

                </span>

            </div>

        `).join('')

        : empty('MVP 투표 기록이 없습니다.');

    openDialog('gameResultDialog');

}


// ========================================
// 18. 포인트 변경 미리보기
// ========================================

function renderPointPreview() {

    const id = $('pointStudentSelect').value;

    if (!id) {

        setText('selectedStudentPoints', '— P');

        setText('pointAfterPreview', '— P');

        return;

    }

    const current = studentPoints(id);

    const amount = Number($('pointAmount').value);

    setText(

        'selectedStudentPoints',

        `${fmt(current)} P`

    );

    setText(

        'pointAfterPreview',

        Number.isFinite(amount)

            ? `${fmt(current + amount)} P`

            : '— P'

    );

}

function validatePointAmount(value) {

    const amount = Number(value);

    if (

        !Number.isInteger(amount) ||

        amount === 0 ||

        amount < -2147483648 ||

        amount > 2147483647

    ) {

        throw new Error('0이 아닌 정수 포인트를 입력하세요.');

    }

    return amount;

}

async function saveTeacherPoints() {

    await runButton(

        'saveTeacherPointsButton',

        async () => {

            const id = Number($('pointStudentSelect').value);

            const amount = validatePointAmount(

                $('pointAmount').value

            );

            const reason = $('pointReason').value.trim();

            if (!getStudent(id)) {

                throw new Error('학생을 선택하세요.');

            }

            if (!reason) {

                throw new Error('포인트 변경 사유를 입력하세요.');

            }

            if (!confirm(

                `${studentName(id)} 학생에게 ` +

                `${signed(amount)} P를 적용할까요?`

            )) return;

            await rpc('teacher_points', {

                p_student: id,

                p_amount: amount,

                p_reason: reason

            });

            $('pointAmount').value = '';

            $('pointReason').value = '';

            await refresh();

            toast('포인트 변경을 완료했습니다.');

        },

        'pointFormError'

    );

}


// ========================================
// 19. 포인트 지급 기록
// ========================================

function renderPointHistory() {

    const transactions = state.transactions;

    $('pointHistoryList').innerHTML = transactions.length

        ? transactions.map(transaction => `

            <div class="admin-list-row">

                <div class="admin-list-main">

                    <div class="admin-list-title">

                        ${esc(studentName(transaction.student_id))}

                    </div>

                    <div class="point-source">

                        ${esc(POINT_SOURCES[transaction.source])}

                        ·

                        ${esc(formatDateTime(transaction.created_at))}

                    </div>

                    <div class="admin-description">

                        ${esc(transaction.reason ?? '')}

                    </div>

                </div>

                <div class="point-amount

                    ${num(transaction.amount) >= 0

                        ? 'point-positive'

                        : 'point-negative'}">

                    ${signed(transaction.amount)} P

                </div>

                ${transaction.source === 'teacher' ? `

                    <button data-edit-point="${transaction.id}">

                        수정

                    </button>

                ` : ''}

            </div>

        `).join('')

        : empty('포인트 변경 기록이 없습니다.');

    $('loadMorePointsButton').hidden =

        transactions.length < state.pointLimit;

}

function openPointEdit(id) {

    const transaction = state.transactions.find(

        t => sameId(t.id, id)

    );

    if (!transaction || transaction.source !== 'teacher') {

        return;

    }

    state.selectedTransaction = transaction.id;

    setText(

        'pointEditStudentName',

        studentName(transaction.student_id)

    );

    $('pointEditAmount').value = transaction.amount;

    $('pointEditReason').value = transaction.reason ?? '';

    formError('pointEditError');

    openDialog('pointEditDialog');

}

async function savePointEdit() {

    await runButton(

        'pointEditSaveButton',

        async () => {

            const amount = validatePointAmount(

                $('pointEditAmount').value

            );

            const reason = $('pointEditReason').value.trim();

            if (!reason) {

                throw new Error('변경 사유를 입력하세요.');

            }

            await rpc('edit_teacher_points', {

                p_transaction: state.selectedTransaction,

                p_amount: amount,

                p_reason: reason

            });

            closeDialog('pointEditDialog');

            await refresh();

            toast('포인트 기록을 수정했습니다.');

        },

        'pointEditError'

    );

}

async function deletePoint() {

    await runButton(

        'pointEditDeleteButton',

        async () => {

            if (!confirm(

                '해당 포인트 지급 기록을 삭제할까요?\n' +

                '누적 포인트에도 반영됩니다.'

            )) return;

            await rpc('delete_teacher_points', {

                p_transaction: state.selectedTransaction

            });

            closeDialog('pointEditDialog');

            await refresh();

            toast('포인트 기록을 삭제했습니다.');

        },

        'pointEditError'

    );

}


// ========================================
// 20. 팀장 및 MVP 투표 생성
// ========================================

async function startLeaderPolls(buttonId) {

    await runButton(buttonId, async () => {

        if (!state.settings?.teams_locked) {

            throw new Error('먼저 팀 편성을 확정하세요.');

        }

        if (!confirm(

            '4개 팀의 팀장 선출 투표를 시작할까요?'

        )) return;

        await createLeaderPolls();

        await refresh();

        showPage('votes');

        toast('팀장 투표를 생성했습니다.');

    });

}

async function startMvpPolls() {

    await runButton('createMvpPollsButton', async () => {

        const gameId = $('mvpGameSelect').value;

        const game = getGame(gameId);

        if (

            !game ||

            game.status !== 'finished' ||

            game.kind !== 'point'

        ) {

            throw new Error('완료된 포인트 게임을 선택하세요.');

        }

        await rpc('create_mvp_polls', {

            p_game: game.id

        });

        await refresh();

        toast('MVP 투표를 생성했습니다.');

    });

}


// ========================================
// 21. 투표 목록
// ========================================

function pollTitle(poll) {

    return poll.kind === 'leader'

        ? `${teamName(poll.team_id)} 팀장 선출`

        : `${getGame(poll.game_id)?.title ?? '게임'} · ` +

          `${teamName(poll.team_id)} MVP`;

}

function eligibleVoters(poll) {

    const members = state.students.filter(

        s => sameId(s.team_id, poll.team_id)

    );

    if (poll.kind === 'leader') return members;

    const ids = new Set(

        state.participants

            .filter(p => sameId(p.game_id, poll.game_id))

            .map(p => p.student_id)

    );

    return members.filter(s => ids.has(s.id));

}

function renderPolls() {

    const kind = $('pollKindFilter').value;

    const status = $('pollStatusFilter').value;

    const polls = state.polls.filter(poll => {

        if (kind !== 'all' && poll.kind !== kind) {

            return false;

        }

        if (status === 'open' && !poll.open) {

            return false;

        }

        if (status === 'closed' && poll.open) {

            return false;

        }

        return true;

    });

    $('pollAdminList').innerHTML = polls.length

        ? polls.map(poll => {

            const voters = eligibleVoters(poll);

            const count = state.votes.filter(

                v => sameId(v.poll_id, poll.id)

            ).length;

            return `

                <div class="poll-card">

                    <div class="row between">

                        <span class="badge">

                            ${poll.kind === 'leader'

                                ? '팀장 투표'

                                : 'MVP 투표'}

                        </span>

                        <small style="color:

                            ${poll.open

                                ? 'var(--green)'

                                : 'var(--muted)'}">

${poll.needs_restart

    ? '재투표 필요'

    : poll.open

        ? `${poll.round_number ?? 1}차 투표 진행 중`

        : '종료'}

                        </small>

                    </div>

                    <strong>

                        ${esc(pollTitle(poll))}

                    </strong>

                    <div class="admin-description">

                        투표 참여 ${count} / ${voters.length}명

                    </div>

                    ${poll.winner != null ? `

                        <strong style="color:var(--accent)">

                            당선: ${esc(studentName(poll.winner))}

                        </strong>

                    ` : ''}

<button data-poll-result="${poll.id}">

    ${poll.open

        ? '투표 참여 현황'

        : '투표 결과 확인'}

</button>

<button
    class="danger"
    data-restart-poll="${poll.id}">

    재투표 시작

</button>

                </div>

            `;

        }).join('')

        : empty('투표 기록이 없습니다.');

}


// ========================================
// 22. 투표 결과 및 동점 처리
// ========================================

async function openPollResult(id) {

    await refresh();

    const poll = getPoll(id);

    if (!poll) return;

    state.selectedPoll = poll.id;

    const voters = eligibleVoters(poll);

    const votedIds = new Set(

        state.votes

            .filter(v => sameId(v.poll_id, poll.id))

            .map(v => Number(v.voter))

    );

    setText(

        'pollResultTitle',

        pollTitle(poll)

    );

    setText(

        'pollResultSummary',

        `${poll.round_number ?? 1}차 투표 · ` +

        `${votedIds.size} / ${voters.length}명 완료`

    );

    $('pollTiePanel').hidden = true;

    $('finalizePollButton').hidden = true;

    formError('pollResultError', '');


    if (poll.open || poll.needs_restart) {

        $('pollResultList').innerHTML =

            voters.map(student => `

                <div class="row between"
                     style="padding:12px 0">

                    <strong>

                        ${esc(student.name)}

                    </strong>

                    <span style="color:${
                        votedIds.has(Number(student.id))

                            ? 'var(--green)'

                            : 'var(--muted)'
                    }">

                        ${votedIds.has(Number(student.id))

                            ? '투표 완료'

                            : '미투표'}

                    </span>

                </div>

            `).join('');


        if (poll.needs_restart) {

            formError(

                'pollResultError',

                '유효한 투표가 없습니다. ' +

                '재투표를 시작해주세요.'

            );

        }

    } else {

        $('pollResultList').innerHTML = `

            <div style="text-align:center;
                        padding:24px">

                <small>최종 당선자</small>

                <h2 style="color:var(--accent)">

                    ${poll.winner != null

                        ? esc(studentName(poll.winner))

                        : '당선자 없음'}

                </h2>

                ${poll.kind === 'mvp' &&
                  poll.winner != null

                    ? '<strong>+30 P</strong>'

                    : ''}

            </div>

        `;

    }

    openDialog('pollResultDialog');

}


async function finalizePoll() {

    await rpc('advance_due_polls');

    closeDialog('pollResultDialog');

    await refresh();

}


async function restartPoll(id) {

    const poll = getPoll(id);

    if (!poll) return;

    const message =

        `${pollTitle(poll)} 재투표를 시작할까요?\n\n` +

        '기존 투표 결과가 초기화됩니다.\n' +

        '전체 후보를 대상으로 20초간 진행합니다.' +

        (poll.kind === 'mvp' && poll.winner != null

            ? '\n기존 MVP의 30P가 회수됩니다.'

            : '') +

        (poll.kind === 'leader' && poll.winner != null

            ? '\n기존 팀장 지정이 해제됩니다.'

            : '');

    if (!confirm(message)) return;

    await rpc('restart_poll', {

        p_poll: poll.id

    });

    await refresh();

    toast('20초 재투표를 시작했습니다.');

}

// ========================================
// 23. 종이 뽑기 경품 구성
// ========================================

function addPrize(name = '', count = 1) {

    const row = document.createElement('div');

    row.className = 'prize-row';

    row.innerHTML = `

        <input

            class="prize-name"

            maxlength="80"

            placeholder="경품 이름"

            value="${esc(name)}">

        <input

            class="prize-count"

            type="number"

            min="1"

            max="1000"

            step="1"

            value="${num(count)}">

        <button

            class="danger"

            data-remove-prize="true"

            aria-label="경품 삭제">

            ✕

        </button>

    `;

    $('prizeList').append(row);

    renderLotteryPreview();

}

function readPrizes() {

    return [...document.querySelectorAll('.prize-row')]

        .map(row => ({

            name: row.querySelector('.prize-name')

                .value.trim(),

            count: Number(

                row.querySelector('.prize-count').value

            )

        }));

}

function renderLotteryPreview() {

    const prizes = readPrizes();

    const winning = prizes.reduce(

        (sum, prize) =>

            sum + Math.max(0, Math.floor(prize.count) || 0),

        0

    );

    const blanks = Math.max(

        0,

        Math.floor(Number($('blankTicketCount').value)) || 0

    );

    setText('winningTicketCount', winning);

    setText('blankTicketPreview', blanks);

    setText('totalTicketCount', winning + blanks);

}


// ========================================
// 24. 종이 뽑기 생성
// ========================================

async function createLottery() {

    await runButton(

        'createLotteryButton',

        async () => {

            const title = $('lotteryTitle').value.trim();

            const prizes = readPrizes();

            const blanks = Number($('blankTicketCount').value);

            if (!title) {

                throw new Error('뽑기 이름을 입력하세요.');

            }

            if (prizes.some(prize =>

                !prize.name ||

                !Number.isInteger(prize.count) ||

                prize.count < 1 ||

                prize.count > 1000

            )) {

                throw new Error('경품 이름과 개수를 확인하세요.');

            }

            if (!Number.isInteger(blanks) || blanks < 0) {

                throw new Error('꽝 개수를 확인하세요.');

            }

            const total = prizes.reduce(

                (sum, prize) => sum + prize.count,

                blanks

            );

            if (total < 1 || total > 1000) {

                throw new Error(

                    '전체 종이 개수는 1~1000개로 설정하세요.'

                );

            }

            if (!confirm(

                `${total}개의 종이로 뽑기를 생성할까요?`

            )) return;

            unwrap(

                await supabase

                    .from('draw_sessions')

                    .insert({

                        title,

                        kind: 'paper',

                        status: 'open',

                        config: {

                            prizes,

                            blanks,

                            total,

                            version: 1

                        }

                    })

            );

            $('lotteryTitle').value = '';

            $('blankTicketCount').value = 0;

            $('prizeList').replaceChildren();

            addPrize();

            await refresh();

            toast('종이 뽑기 설정을 저장했습니다.');

        },

        'lotteryFormError'

    );

}


// ========================================
// 25. 뽑기 목록 및 상세
// ========================================

function renderLotteries() {

    $('lotteryAdminList').innerHTML = state.lotteries.length

        ? state.lotteries.map(lottery => `

            <div class="admin-list-row">

                <div class="admin-list-main">

                    <div class="admin-list-title">

                        ${esc(lottery.title)}

                    </div>

                    <div class="admin-list-sub">

                        전체 ${num(lottery.config?.total)}개

                        ·

                        ${lottery.status === 'open'

                            ? '진행 가능'

                            : '종료'}

                    </div>

                </div>

                <button data-lottery-detail="${lottery.id}">

                    상세

                </button>

            </div>

        `).join('')

        : empty('생성된 종이 뽑기가 없습니다.');

}

async function openLotteryDetail(id) {

    const lottery = state.lotteries.find(

        l => sameId(l.id, id)

    );

    if (!lottery) return;

    state.selectedLottery = lottery.id;

    const results = unwrap(

        await supabase

            .from('draw_results')

            .select('id,student_id,result')

            .eq('session_id', lottery.id)

    ) ?? [];

    const total = num(lottery.config?.total);

    setText('lotteryDetailTitle', lottery.title);

    $('lotteryDetailSummary').innerHTML = `

        <div class="row between">

            <span>전체 종이</span>

            <strong>${total}개</strong>

        </div>

        <div class="row between">

            <span>추첨 기록</span>

            <strong>${results.length}개</strong>

        </div>

        <div class="row between">

            <span>남은 종이</span>

            <strong>

                ${Math.max(0, total - results.length)}개

            </strong>

        </div>

    `;

    const prizes = lottery.config?.prizes ?? [];

    $('lotteryDetailPrizeList').innerHTML = `

        ${prizes.map(prize => `

            <div class="admin-list-row">

                <strong>${esc(prize.name)}</strong>

                <span>${num(prize.count)}개</span>

            </div>

        `).join('')}

        <div class="admin-list-row">

            <strong>꽝</strong>

            <span>${num(lottery.config?.blanks)}개</span>

        </div>

    `;

    // 실제 추첨 RPC 구현 전까지 비활성화한다.

    $('lotteryDetailOpenButton').disabled = true;

    setText(

        'lotteryDetailOpenButton',

        '추첨 기능 구현 예정'

    );

    $('lotteryDetailCloseButton').hidden =

        lottery.status !== 'open';

    openDialog('lotteryDetailDialog');

}

async function closeLottery() {

    await runButton('lotteryDetailCloseButton', async () => {

        if (!confirm('해당 종이 뽑기를 종료할까요?')) return;

        unwrap(

            await supabase

                .from('draw_sessions')

                .update({ status: 'closed' })

                .eq('id', state.selectedLottery)

                .eq('kind', 'paper')

        );

        closeDialog('lotteryDetailDialog');

        await refresh();

        toast('뽑기를 종료했습니다.');

    });

}


// ========================================
// 26. 시즌 현황 및 전체 순위
// ========================================

function renderSeason() {

    const end = state.settings?.season_end;

    setText(

        'seasonEndDate',

        end ? formatDate(end) : '미설정'

    );

    setText(

        'seasonStatus',

        end && today() > end

            ? '종료일 경과'

            : '진행 중'

    );

    const count = state.games.filter(

        g => g.status === 'finished' && g.kind === 'point'

    ).length;

    setText('seasonGameCount', `${count}개`);

    const ranking = [...state.ranking].sort(

        (a, b) =>

            num(a.rank) - num(b.rank) ||

            num(a.student_id) - num(b.student_id)

    );

    $('seasonRankingList').innerHTML = ranking.map(row => `

        <div class="season-ranking-row">

            <div class="season-ranking-rank"

                 style="color:

                    ${num(row.rank) === 1

                        ? 'var(--yellow)'

                        : 'var(--text)'}">

                ${row.rank}위

            </div>

            <div class="season-ranking-name">

                ${esc(studentName(row.student_id))}

            </div>

            <div class="season-ranking-points">

                ${fmt(row.points)} P

            </div>

            <div class="season-ranking-mvp">

                ★ ${num(row.mvp_count)}회

            </div>

        </div>

    `).join('');

    $('seasonTeamGrid').innerHTML = state.teamStats.map(team => `

        <div class="team-admin-card"

             style="--team:${teamColor(team.team_id)}">

            <div class="team-admin-title">

                ${esc(team.team_name)}

            </div>

            <div class="team-admin-total">

                1위 ${num(team.wins)}회

                <br>

                2위 ${num(team.second_places)}회

                <br>

                3위 ${num(team.third_places)}회

                <br>

                4위 ${num(team.fourth_places)}회

            </div>

            <div class="team-admin-total">

                경기 누적 포인트

                <br>

                <strong>

                    ${fmt(team.game_points)} P

                </strong>

            </div>

            <div class="team-admin-total">

                팀원 개인 포인트 합계

                <br>

                <strong>

                    ${fmt(team.member_points)} P

                </strong>

            </div>

        </div>

    `).join('');

    // 시즌 확정은 별도의 서버 기능 구현 후 활성화한다.

    $('finalizeSeasonButton').disabled = true;

}


// ========================================
// 27. 전체 순위 CSV 내보내기
// ========================================

function csvCell(value) {

    let text = String(value ?? '');

    // 스프레드시트 수식 삽입 방지

    if (

        typeof value === 'string' &&

        /^[\s]*[=+\-@]/.test(text)

    ) {

        text = "'" + text;

    }

    return `"${text.replace(/"/g, '""')}"`;

}

function exportRanking() {

    const rows = [

        [

            '순위',

            '학번',

            '이름',

            '팀',

            '누적 포인트',

            'MVP 횟수'

        ],

        ...[...state.ranking]

            .sort((a, b) =>

                num(a.rank) - num(b.rank) ||

                num(a.student_id) - num(b.student_id)

            )

            .map(row => {

                const student = getStudent(row.student_id);

                return [

                    num(row.rank),

                    studentNumber(row.student_id),

                    student?.name ?? '',

                    teamName(student?.team_id),

                    num(row.points),

                    num(row.mvp_count)

                ];

            })

    ];

    const csv = '\uFEFF' + rows.map(

        row => row.map(csvCell).join(',')

    ).join('\r\n');

    const blob = new Blob([csv], {

        type: 'text/csv;charset=utf-8;'

    });

    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');

    link.href = url;

    link.download = `3반게임_개인순위_${today()}.csv`;

    document.body.append(link);

    link.click();

    link.remove();

    setTimeout(() => URL.revokeObjectURL(url), 1000);

    toast('순위 CSV를 생성했습니다.');

}


// ========================================
// 28. 관리자 비밀번호 변경
// ========================================

function openPasswordDialog() {

    $('newPassword').value = '';

    $('confirmPassword').value = '';

    formError('passwordDialogError');

    openDialog('passwordDialog');

}

async function savePassword() {

    await runButton(

        'savePasswordButton',

        async () => {

            const password = $('newPassword').value;

            const confirmation = $('confirmPassword').value;

            if (password.length < 12) {

                throw new Error(

                    '비밀번호는 12자 이상이어야 합니다.'

                );

            }

            if (password !== confirmation) {

                throw new Error('비밀번호가 일치하지 않습니다.');

            }

            await changePassword(password);

            $('newPassword').value = '';

            $('confirmPassword').value = '';

            closeDialog('passwordDialog');

            toast('비밀번호를 변경했습니다.');

        },

        'passwordDialogError'

    );

}


// ========================================
// 29. 화면별 데이터 표시
// ========================================

function renderCurrentPage() {

    switch (state.page) {

        case 'home':

            renderDashboard();

            break;

        case 'students':

            renderStudents();

            break;

        case 'teams':

            renderTeams();

            break;

        case 'attendance':

            renderAttendance();

            break;

        case 'games':

            renderGames();

            break;

        case 'points':

            renderPointPreview();

            loadPointHistory().catch(

                error => showError(error.message)

            );

            break;

        case 'votes':

            renderPolls();

            break;

        case 'lottery':

            renderLotteries();

            break;

        case 'season':

            renderSeason();

            break;

    }

}

function renderAll() {

    renderSelectOptions();

    renderDashboard();

    renderCurrentPage();

    if (!$('gameStartDialog').hidden) {

        renderGameParticipants();

    }

}


// ========================================
// 30. 전체 데이터 갱신
// ========================================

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

            '데이터 조회 실패: ' + error.message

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

    refreshTimer = setTimeout(refresh, 400);

}


// ========================================
// 31. 실시간 데이터 동기화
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

        'class3-admin-realtime'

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

        'draw_sessions',

        'draw_results',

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

            scheduleRefresh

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
// 32. 화면 이동
// ========================================

function openDisplay() {

    window.location.href = './display.html';

}

function openTools() {

    window.location.href = './tools.html';

}


// ========================================
// 33. 버튼 이벤트 연결
// ========================================

function bindEvents() {

    document.addEventListener('click', async event => {

        const button = event.target.closest('button');

        if (!button || button.disabled) return;

        const data = button.dataset;

        try {

            if (data.page) {

                showPage(data.page);

            }

            if (data.go) {

                showPage(data.go);

            }

            if (data.close) {

                closeDialog(data.close);

            }

            if (data.editStudent) {

                openStudent(Number(data.editStudent));

            }

            if (data.swapStudent) {

                selectSwapStudent(Number(data.swapStudent));

            }

            if (data.editGame) {

                openEditor(data.editGame);

            }

            if (data.deleteGame) {

                button.disabled = true;

                try {

                    await deleteGame(data.deleteGame);

                } finally {

                    button.disabled = false;

                }

            }

            if (data.startGame) {

                await openGameStart(data.startGame);

            }

            if (data.finishGame) {

                openGameFinish(data.finishGame);

            }

            if (data.cancelGame) {

    button.disabled = true;

    try {

        await cancelGame(data.cancelGame);

    } finally {

        button.disabled = false;

    }

}

if (data.correctGame) {

    openGameFinish(data.correctGame);

}

            if (data.gameResult) {

                openGameResult(data.gameResult);

            }

            if (data.openDisplay) {

                openDisplay();

            }

            if (data.gameParticipant) {

                const id = Number(data.gameParticipant);

                if (!isAtSchool(id)) return;

                if (state.selectedParticipants.has(id)) {

                    state.selectedParticipants.delete(id);

                } else {

                    state.selectedParticipants.add(id);

                }

                renderGameParticipants();

            }

            if (data.pointAmount) {

                $('pointAmount').value = data.pointAmount;

                renderPointPreview();

            }

            if (data.editPoint) {

                openPointEdit(data.editPoint);

            }

            if (data.pollResult) {

                await openPollResult(data.pollResult);

            }

            if (data.restartPoll) {

    button.disabled = true;

    try {

        await restartPoll(data.restartPoll);

    } finally {

        button.disabled = false;

    }

}

            if (data.removePrize) {

                button.closest('.prize-row')?.remove();

                renderLotteryPreview();

            }

            if (data.lotteryDetail) {

                await openLotteryDetail(data.lotteryDetail);

            }

        } catch (error) {

            showError(error.message);

        }

    });

    const bind = (id, event, action) => {

        $(id).addEventListener(event, async e => {

            try {

                await action(e);

            } catch (error) {

                console.error(error);

                showError(error.message);

            }

        });

    };

    bind('refreshButton', 'click', refresh);

    bind('openDisplayButton', 'click', openDisplay);

    bind('moreDisplayButton', 'click', openDisplay);

    bind('openToolsButton', 'click', openTools);

    bind('openEditorButton', 'click', () => openEditor());

    bind('createGameButton', 'click', () => openEditor());


    // 학생 관리

    bind('studentSearch', 'input', renderStudents);

    bind('studentTeamFilter', 'change', renderStudents);

    bind('studentSort', 'change', renderStudents);

    bind('saveStudentButton', 'click', saveStudent);

    bind('studentPointShortcut', 'click', () => {

        const id = state.selectedStudent;

        closeDialog('studentDialog');

        $('pointStudentSelect').value = id;

        $('pointHistoryStudent').value = id;

        showPage('points');

    });

    bind('studentAttendanceShortcut', 'click', () => {

        const id = state.selectedStudent;

        closeDialog('studentDialog');

        $('attendanceTeamFilter').value = 'all';

        showPage('attendance');

        const row = document.querySelector(

            `[data-attendance-row="${Number(id)}"]`

        );

        row?.scrollIntoView({

            behavior: 'smooth',

            block: 'center'

        });

    });


    // 팀 관리

    bind('generateTeamsButton', 'click', () =>

        generateTeams('generateTeamsButton')

    );

    bind('regenerateTeamsButton', 'click', () =>

        generateTeams('regenerateTeamsButton')

    );

    bind('confirmTeamsButton', 'click', saveTeams);

    bind('createLeaderPollsButton', 'click', () =>

        startLeaderPolls('createLeaderPollsButton')

    );


    // 출석 관리

    bind('attendanceDate', 'change', loadAttendance);

    bind('attendanceTeamFilter', 'change', renderAttendance);

    bind('attendanceTodayButton', 'click', async () => {

        $('attendanceDate').value = today();

        await loadAttendance();

    });

    bind('previousAttendanceDay', 'click', () =>

        moveAttendanceDate(-1)

    );

    bind('nextAttendanceDay', 'click', () =>

        moveAttendanceDate(1)

    );

    bind('attendanceAdminList', 'change', async event => {

        const id = Number(

            event.target.dataset.attendanceStudent

        );

        if (!id) return;

        await changeAttendance(

            id,

            event.target.value,

            event.target

        );

    });

    bind('markUncheckedPresentButton', 'click', () =>

        bulkAttendance(

            'present',

            'markUncheckedPresentButton'

        )

    );

    bind('markUncheckedAbsentButton', 'click', () =>

        bulkAttendance(

            'absent',

            'markUncheckedAbsentButton'

        )

    );


    // 게임 관리

    bind('gameSearch', 'input', renderGames);

    bind('gameStatusFilter', 'change', renderGames);

    bind('gameKindFilter', 'change', renderGames);

    bind('gameDateFilter', 'change', renderGames);

    bind('clearGameDateFilter', 'click', () => {

        $('gameDateFilter').value = '';

        renderGames();

    });

    bind('gameSelectPresentButton', 'click',

        selectPresentStudents

    );

    bind('gameClearSelectionButton', 'click', () => {

        state.selectedParticipants.clear();

        renderGameParticipants();

    });

    bind('gameStartConfirmButton', 'click', startGame);

    bind('gameFinishRankList', 'change', event => {

        const id = Number(event.target.dataset.finishRank);

        if (!id) return;

        state.ranks[id] = Number(event.target.value);

        renderRankPreview();

    });

    bind('gameFinishConfirmButton', 'click', finishGame);


    // 포인트 관리

    bind('pointStudentSelect', 'change', renderPointPreview);

    bind('pointAmount', 'input', renderPointPreview);

    bind('saveTeacherPointsButton', 'click', saveTeacherPoints);

    bind('refreshPointsButton', 'click', loadPointHistory);

    bind('pointHistoryStudent', 'change', async () => {

        state.pointLimit = 50;

        await loadPointHistory();

    });

    bind('pointHistorySource', 'change', async () => {

        state.pointLimit = 50;

        await loadPointHistory();

    });

    bind('loadMorePointsButton', 'click', async () => {

        state.pointLimit += 50;

        await loadPointHistory();

    });

    bind('pointEditSaveButton', 'click', savePointEdit);

    bind('pointEditDeleteButton', 'click', deletePoint);


    // 투표 관리

    bind('voteCreateLeaderButton', 'click', () =>

        startLeaderPolls('voteCreateLeaderButton')

    );

    bind('createMvpPollsButton', 'click', startMvpPolls);

    bind('pollKindFilter', 'change', renderPolls);

    bind('pollStatusFilter', 'change', renderPolls);

    bind('finalizePollButton', 'click', finalizePoll);


    // 종이 뽑기

    bind('addPrizeButton', 'click', () => addPrize());

    bind('prizeList', 'input', renderLotteryPreview);

    bind('blankTicketCount', 'input', renderLotteryPreview);

    bind('createLotteryButton', 'click', createLottery);

    bind('lotteryDetailCloseButton', 'click', closeLottery);


    // 시즌 관리

    bind('exportRankingButton', 'click', exportRanking);


    // 계정 관리

    bind('changePasswordButton', 'click', openPasswordDialog);

    bind('savePasswordButton', 'click', savePassword);

    bind('logoutButton', 'click', async () => {

        if (!confirm('로그아웃할까요?')) return;

        await logout();

    });


    // 연결 상태 관리

    window.addEventListener('online', scheduleRefresh);

    window.addEventListener('offline', () => {

        setConnection(false);

    });

    document.addEventListener('visibilitychange', () => {

        if (!document.hidden) {

            scheduleRefresh();

        }

    });

}


// ========================================
// 34. 관리자 화면 초기 실행
// ========================================

async function initialize() {

    try {

        await requireRole(['admin']);

        const profile = await getProfile();

        if (!profile || profile.role !== 'admin') {

            window.location.replace('./index.html');

            return;

        }

        state.profile = profile;

        $('attendanceDate').value = today();

        $('attendanceDate').max = today();

        $('pointReason').value = '';

        $('pointEditReason').value = '';

        addPrize();

        bindEvents();

        await loadData();

        renderAll();

        $('loadingScreen').hidden = true;

        $('adminApp').hidden = false;

        subscribeRealtime();

        // RLS 또는 일시적인 연결 문제로
        // 실시간 이벤트가 누락될 경우를 대비한다.

        setInterval(() => {

            if (!document.hidden) {

                $('attendanceDate').max = today();

                scheduleRefresh();

            }

        }, 15000);

        supabase.auth.onAuthStateChange(event => {

            if (event === 'SIGNED_OUT') {

                window.location.replace('./index.html');

            }

        });

    } catch (error) {

        console.error(error);

        setText(

            'loadingMessage',

            '관리자 화면을 불러오지 못했습니다. ' +

            (error.message ?? '')

        );

        const spinner = document.querySelector(

            '.admin-spinner'

        );

        if (spinner) spinner.hidden = true;

        const retry = document.createElement('button');

        retry.textContent = '다시 시도';

        retry.addEventListener('click', () => {

            window.location.reload();

        });

        const back = document.createElement('button');

        back.textContent = '로그인 화면으로';

        back.addEventListener('click', () => {

            window.location.replace('./index.html');

        });

        $('loadingScreen').append(retry, back);

    }

}

initialize();

// ========================================
// 학생 비밀번호 초기화
// ========================================

function installPasswordResetButton() {

    if (
        !state.profile ||
        state.profile.role !== 'admin'
    ) return;

    if (
        document.getElementById(
            'resetStudentPasswordButton'
        )
    ) return;

    const anchor = document.getElementById(
        'studentDialogError'
    );

    if (!anchor) return;

    const button = document.createElement(
        'button'
    );

    button.id = 'resetStudentPasswordButton';

    button.type = 'button';

    button.className = 'danger full';

    button.textContent = '학생 비밀번호 초기화';

    button.style.marginTop = '12px';

    anchor.before(button);

    button.addEventListener(
        'click',
        resetSelectedStudentPassword
    );

}


async function resetSelectedStudentPassword() {

    if (state.profile?.role !== 'admin') return;

    const student = getStudent(
        state.selectedStudent
    );

    if (!student) return;

    if (!confirm(

        `${student.name} 학생의 비밀번호를 ` +

        '초기화할까요?\n\n' +

        '기존 출석, 포인트, 게임 기록은 유지됩니다.'

    )) return;

    const button = document.getElementById(
        'resetStudentPasswordButton'
    );

    button.disabled = true;

    try {

        const { data, error } =
            await supabase.functions.invoke(

                'reset-student-password',

                {

                    body: {

                        student_id: student.id

                    }

                }

            );

        if (error) throw error;

        if (!data?.success) {

            throw new Error(

                data?.error ??
                '비밀번호 초기화 실패'

            );

        }

        alert(

            `${student.name} 학생의 ` +

            '비밀번호가 초기화되었습니다.\n\n' +

            `초기 비밀번호: ${data.initial_password}\n\n` +

            '학생에게 비밀번호 변경을 안내해주세요.' +

            (data.audit_logged === false

                ? '\n작업 기록 저장에 실패했습니다.'

                : '')

        );

        toast('비밀번호 초기화 완료');

    } catch (error) {

        alert(

            '비밀번호 초기화 실패\n' +

            error.message

        );

    } finally {

        button.disabled = false;

    }

}


setInterval(installPasswordResetButton, 1000);

// ========================================
// 관리자 작업 기록 조회
// ========================================

const AUDIT_TABLE_LABELS = {

    students: '학생 정보',

    student_stats: '학생 능력치',

    teams: '팀 정보',

    attendance: '출석',

    games: '게임',

    game_participants: '게임 참가자',

    game_results: '게임 결과',

    point_transactions: '포인트',

    polls: '투표',

    settings: '시즌 설정',

    draw_sessions: '추첨',

    'auth.users': '계정 관리'

};


const AUDIT_ACTION_LABELS = {

    INSERT: '등록',

    UPDATE: '변경',

    DELETE: '삭제',

    PASSWORD_RESET: '비밀번호 초기화'

};


function installAuditLogButton() {

    if (state.profile?.role !== 'admin') return;

    if (document.getElementById(
        'openAuditLogButton'
    )) return;

    const menu = document.querySelector(

        '#page-more .admin-panel'

    );

    if (!menu) return;

    const button = document.createElement(
        'button'
    );

    button.id = 'openAuditLogButton';

    button.textContent = '관리자 작업 기록';

    button.addEventListener(
        'click',
        openAuditLogs
    );

    menu.appendChild(button);

}


function getAuditLogDialog() {

    let dialog = document.getElementById(
        'auditLogDialog'
    );

    if (dialog) return dialog;

    dialog = document.createElement('div');

    dialog.id = 'auditLogDialog';

    dialog.hidden = true;

    dialog.style.cssText = `

        position:fixed;
        inset:0;
        z-index:9999;
        background:#000b;
        padding:12px;
        display:flex;
        align-items:center;
        justify-content:center;

    `;

    dialog.innerHTML = `

        <div style="

            background:#111827;
            color:#fff;
            width:100%;
            max-width:600px;
            max-height:90vh;
            overflow:auto;
            padding:18px;
            border-radius:16px;

        ">

            <div class="row between">

                <h2>관리자 작업 기록</h2>

                <button id="closeAuditLogButton">

                    닫기

                </button>

            </div>

            <button
                id="refreshAuditLogButton"
                class="full"
                style="margin:12px 0">

                새로고침

            </button>

            <div id="auditLogContent">

                불러오는 중...

            </div>

        </div>

    `;

    document.body.appendChild(dialog);

    document.getElementById(

        'closeAuditLogButton'

    ).addEventListener('click', () => {

        dialog.hidden = true;

    });

    document.getElementById(

        'refreshAuditLogButton'

    ).addEventListener(

        'click',

        loadAuditLogs

    );

    return dialog;

}


async function openAuditLogs() {

    if (state.profile?.role !== 'admin') return;

    const dialog = getAuditLogDialog();

    dialog.hidden = false;

    await loadAuditLogs();

}


async function loadAuditLogs() {

    const content = document.getElementById(
        'auditLogContent'
    );

    if (!content) return;

    content.textContent = '불러오는 중...';

    try {

        const { data, error } =
            await supabase

                .from('admin_audit_logs')

                .select('*')

                .order('id', {

                    ascending: false

                })

                .limit(100);

        if (error) throw error;

        if (!data?.length) {

            content.textContent =
                '아직 작업 기록이 없습니다.';

            return;

        }

        content.innerHTML = `

            <p style="color:#94a3b8;
                      margin-bottom:12px">

                최근 작업 기록 100건

            </p>

            ${data.map(log => {

                const time =
                    new Date(log.created_at)
                    .toLocaleString('ko-KR', {

                        timeZone: 'Asia/Seoul'

                    });

                return `

                    <details style="

                        background:#1e293b;
                        border-radius:10px;
                        padding:14px;
                        margin-bottom:10px;

                    ">

                        <summary style="
                            cursor:pointer">

                            <strong>

                                ${esc(

                                    AUDIT_TABLE_LABELS[
                                        log.target_table
                                    ] ??
                                    log.target_table

                                )}

                                ·

                                ${esc(

                                    AUDIT_ACTION_LABELS[
                                        log.action
                                    ] ??
                                    log.action

                                )}

                            </strong>

                            <div style="

                                font-size:12px;
                                color:#94a3b8;
                                margin-top:7px;

                            ">

                                ${esc(log.actor_name)}

                                ·

                                ${esc(time)}

                            </div>

                        </summary>

                        <p style="margin-top:12px">

                            변경 전

                        </p>

                        <pre style="

                            white-space:pre-wrap;
                            overflow-wrap:anywhere;
                            font-size:12px;

                        ">${esc(

                            JSON.stringify(
                                log.old_data,
                                null,
                                2
                            )

                        )}</pre>

                        <p>변경 후</p>

                        <pre style="

                            white-space:pre-wrap;
                            overflow-wrap:anywhere;
                            font-size:12px;

                        ">${esc(

                            JSON.stringify(
                                log.new_data,
                                null,
                                2
                            )

                        )}</pre>

                    </details>

                `;

            }).join('')}

        `;

    } catch (error) {

        content.textContent =

            '작업 기록 조회 실패: ' +

            error.message;

    }

}


setInterval(installAuditLogButton, 1000);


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

// ========================================
// 현재 팀 구성에서 수동 편성
// ========================================

(() => {

    const controls = document.getElementById(
        'teamAssignmentControls'
    );

    if (!controls) return;

    if (
        document.getElementById(
            'manualTeamEditButton'
        )
    ) return;

    const button = document.createElement('button');

    button.id = 'manualTeamEditButton';

    button.type = 'button';

    button.textContent = '현재 팀 수동 수정';

    button.style.cssText = `
        padding:12px 16px;
        background:#2563eb;
        color:#ffffff;
        border:1px solid #60a5fa;
        border-radius:10px;
        font-weight:700;
    `;

    controls.appendChild(button);

    button.addEventListener('click', async () => {

        await runButton(

            'manualTeamEditButton',

            async () => {

                const data = await loadTeamData();

                if (data.locked) {

                    throw new Error(
                        '팀 편성 잠금을 먼저 해제해주세요.'
                    );

                }

                if (data.students.length !== 28) {

                    throw new Error(
                        '전체 학생 수가 28명이 아닙니다.'
                    );

                }

                const valid = [1, 2, 3, 4].every(
                    teamId =>

                        data.students.filter(
                            s => Number(s.team_id) === teamId
                        ).length === 7

                );

                if (!valid) {

                    throw new Error(
                        '팀별 인원이 7명이 아닙니다. ' +
                        '자동 편성을 먼저 실행해주세요.'
                    );

                }

                if (
                    state.proposedTeams &&
                    !confirm(
                        '현재 편성 중인 내용을 취소하고 ' +
                        '기존 팀 구성부터 다시 수정할까요?'
                    )
                ) return;

                state.proposedTeams = data.students.map(
                    student => ({

                        ...student,

                        id: Number(student.id),

                        proposed_team: Number(
                            student.team_id
                        ),

                        estimated: student.stats.some(
                            value =>
                                !Number.isFinite(value) ||
                                value < 1 ||
                                value > 10
                        )

                    })
                );

                state.swapTarget = null;

                state.balanceError = null;

                renderTeams();

                toast(
                    '교환할 학생 두 명을 선택해주세요.'
                );

            }

        );

    });

})();

// ========================================
// 3팀 자유 편성 시스템
// ========================================

(() => {

    const originalRenderTeams = renderTeams;

    let draft = null;

    let editing = false;

    const teamIds = [1, 2, 3];

    const panel = document.createElement('div');

    panel.id = 'threeTeamEditor';

    panel.style.cssText = `
        background:#1b2230;
        border:1px solid #343e50;
        border-radius:14px;
        padding:16px;
        margin-bottom:16px;
    `;

    const originalGrid = $('teamAdminGrid');

    if (!originalGrid) return;

    originalGrid.before(panel);


    // 현재 팀 정보 불러오기

    function resetDraft() {

        draft = Object.fromEntries(

            state.students.map(student => [

                student.id,

                teamIds.includes(Number(student.team_id))

                    ? Number(student.team_id)

                    : ''

            ])

        );

    }


    // 팀별 인원 계산

    function getCounts() {

        return teamIds.map(teamId =>

            state.students.filter(student =>

                Number(draft?.[student.id]) === teamId

            ).length

        );

    }


    // 편성 가능 여부 확인

    function validAssignment() {

        const counts = getCounts();

        return state.students.length === 28

            && counts.every(count =>

                count >= 8 && count <= 10

            )

            && counts.reduce((a, b) => a + b, 0) === 28;

    }


    // 학생 명단 및 팀 선택 화면

    function renderEditor() {

        const locked = !!state.settings?.teams_locked;

        if (!draft || locked) {

            resetDraft();

        }

        panel.innerHTML = `

            <h3 style="margin:0 0 16px">

                3팀 자유 편성

            </h3>

            <div
                id="threeTeamCounts"
                style="
                    display:grid;
                    grid-template-columns:repeat(3,1fr);
                    gap:8px;
                    margin-bottom:16px;
                ">
            </div>

            <div
                style="
                    display:flex;
                    flex-direction:column;
                    gap:6px;
                    max-height:55vh;
                    overflow:auto;
                ">

                ${state.students.map(student => `

                    <div style="
                        display:flex;
                        align-items:center;
                        justify-content:space-between;
                        gap:12px;
                        padding:10px;
                        background:#252e3e;
                        border-radius:8px;
                    ">

                        <strong>

                            ${String(student.id).padStart(2, '0')}

                            ${esc(student.name)}

                        </strong>

                        <select
                            data-three-team-student="${student.id}"
                            style="width:120px"
                            ${locked ? 'disabled' : ''}>

                            <option value="">
                                미배정
                            </option>

                            ${teamIds.map(teamId => `

                                <option

                                    value="${teamId}"

                                    ${Number(draft[student.id]) === teamId
                                        ? 'selected'
                                        : ''}>

                                    ${teamId}팀

                                </option>

                            `).join('')}

                        </select>

                    </div>

                `).join('')}

            </div>

            <p
                id="threeTeamStatus"
                style="margin:14px 0">

            </p>

            ${locked ? `

                <p style="color:#45d49b">

                    팀 편성이 확정되었습니다.

                </p>

            ` : `

                <div style="
                    display:flex;
                    flex-wrap:wrap;
                    gap:8px;
                ">

                    <button id="threeTeamAuto">

                        자동 균형 편성

                    </button>

                    <button id="threeTeamReset">

                        변경 취소

                    </button>

                    <button
                        id="threeTeamSave"
                        class="primary">

                        팀 편성 확정

                    </button>

                </div>

            `}

        `;

        updateCounts();

    }


    // 팀별 인원 실시간 표시

    function updateCounts() {

        const counts = getCounts();

        const target = $('threeTeamCounts');

        if (!target) return;

        target.innerHTML = teamIds.map((teamId, index) => {

            const count = counts[index];

            const valid = count >= 8 && count <= 10;

            return `

                <div style="
                    padding:14px 6px;
                    text-align:center;
                    background:#252e3e;
                    border-radius:10px;
                    border-top:3px solid ${
                        TEAM_COLORS[teamId]
                    };
                ">

                    <strong>${teamId}팀</strong>

                    <div style="
                        font-size:24px;
                        font-weight:800;
                        margin:8px 0;
                        color:${valid ? '#45d49b' : '#ff9393'};
                    ">

                        ${count}명

                    </div>

                    <small>8~10명</small>

                </div>

            `;

        }).join('');

        const assigned = counts.reduce(

            (sum, count) => sum + count,

            0

        );

        const status = $('threeTeamStatus');

        if (status) {

            status.textContent =

                '배정 ' + assigned + ' / 28명 · ' +

                (validAssignment()

                    ? '편성 확정 가능'

                    : '팀별 인원을 8~10명으로 맞춰주세요.');

            status.style.color = validAssignment()

                ? '#45d49b'

                : '#ff9393';

        }

        const saveButton = $('threeTeamSave');

        if (saveButton) {

            saveButton.disabled =

                editing || !validAssignment();

        }

    }


    // 학생별 소속 팀 직접 변경

    panel.addEventListener('change', event => {

        const id = event.target.dataset.threeTeamStudent;

        if (!id || editing) return;

        if (state.settings?.teams_locked) return;

        draft[id] = event.target.value

            ? Number(event.target.value)

            : '';

        updateCounts();

    });


    // 3팀 자동 균형 편성

    async function autoBalance() {

        const data = await loadTeamData();

        if (data.locked) {

            throw new Error(
                '이미 확정된 팀입니다.'
            );

        }

        const students = data.students;

        if (students.length !== 28) {

            throw new Error(
                '학생 수를 확인해주세요.'
            );

        }

        const normalized = Array.from(

            { length: 6 },

            (_, k) => {

                const valid = students

                    .map(s => Number(s.stats[k]))

                    .filter(v => v >= 1 && v <= 10);

                const mean = valid.length

                    ? valid.reduce((a,b) => a+b, 0)
                      / valid.length

                    : 5.5;

                const sd = valid.length

                    ? Math.sqrt(

                        valid.reduce(

                            (sum, v) =>
                                sum + (v - mean) ** 2,

                            0

                        ) / valid.length

                    ) || 1

                    : 1;

                return students.map(s => {

                    const v = Number(s.stats[k]);

                    return v >= 1 && v <= 10

                        ? (v - mean) / sd

                        : 0;

                });

            }

        );

        const base = [

            ...Array(10).fill(1),

            ...Array(9).fill(2),

            ...Array(9).fill(3)

        ];

        const sizes = {
            1: 10,
            2: 9,
            3: 9
        };

        function cost(assignments) {

            const sums = [

                null,

                Array(6).fill(0),

                Array(6).fill(0),

                Array(6).fill(0)

            ];

            assignments.forEach((team, index) => {

                for (let k = 0; k < 6; k++) {

                    sums[team][k] += normalized[k][index];

                }

            });

            let error = 0;

            for (const team of teamIds) {

                for (let k = 0; k < 6; k++) {

                    error +=

                        (sums[team][k] / sizes[team]) ** 2;

                }

            }

            return error;

        }

        let best = null;

        let bestCost = Infinity;

        for (let trial = 0; trial < 25; trial++) {

            const a = [...base];

            for (let i = a.length - 1; i > 0; i--) {

                const j = Math.floor(
                    Math.random() * (i + 1)
                );

                [a[i], a[j]] = [a[j], a[i]];

            }

            let current = cost(a);

            for (let step = 0; step < 500; step++) {

                const i = Math.floor(Math.random() * 28);

                const j = Math.floor(Math.random() * 28);

                if (a[i] === a[j]) continue;

                [a[i], a[j]] = [a[j], a[i]];

                const next = cost(a);

                if (next < current) {

                    current = next;

                } else {

                    [a[i], a[j]] = [a[j], a[i]];

                }

            }

            if (current < bestCost) {

                bestCost = current;

                best = [...a];

            }

        }

        draft = Object.fromEntries(

            students.map((student, index) => [

                student.id,

                best[index]

            ])

        );

        renderEditor();

        toast('3팀 자동 균형 편성 완료');

    }


    // 버튼 처리

    panel.addEventListener('click', async event => {

        const button = event.target.closest('button');

        if (!button || editing || button.disabled) return;

        if (state.settings?.teams_locked) return;

        if (button.id === 'threeTeamReset') {

            resetDraft();

            renderEditor();

            return;

        }

        if (button.id === 'threeTeamAuto') {

            editing = true;

            button.disabled = true;

            try {

                await autoBalance();

            } catch (error) {

                showError(error.message);

            } finally {

                editing = false;

                renderEditor();

            }

            return;

        }

        if (button.id !== 'threeTeamSave') return;

        if (!validAssignment()) {

            showError(
                '모든 학생을 배정하고 팀별 8~10명을 맞춰주세요.'
            );

            return;

        }

        if (!confirm('현재 팀 편성을 확정할까요?')) return;

        editing = true;

        updateCounts();

        try {

            const { error } = await supabase.rpc(

                'confirm_teams',

                {

                    p_assignments: draft

                }

            );

            if (error) throw error;

            state.proposedTeams = null;

            state.swapTarget = null;

            draft = null;

            await refresh();

            toast('팀 편성이 확정되었습니다.');

        } catch (error) {

            showError(error.message);

        } finally {

            editing = false;

            renderEditor();

        }

    });


    // 기존 4팀 편성 화면 숨김

    renderTeams = function () {

        originalRenderTeams();

        $('teamAssignmentControls').hidden = true;

        $('teamAdminGrid').hidden = true;

        $('teamBalancePanel').hidden = true;

        renderEditor();

    };

})();

// ========================================
// 게임 바로 시작하기 버튼
// ========================================

(() => {

    const grid = document.querySelector(
        '#page-home .management-grid'
    );

    if (!grid) return;

    if (document.getElementById('quickGameStart')) return;

    const link = document.createElement('a');

    link.id = 'quickGameStart';

    link.href = 'https://quiz-gameboard-pw-v2.baze.cloud/';

    link.target = '_blank';

    link.rel = 'noopener noreferrer';

    link.textContent = '▶ 게임 바로 시작하기';

    link.style.cssText = `
        grid-column:1 / -1;
        width:100%;
        min-height:130px;
        box-sizing:border-box;
        display:flex;
        align-items:center;
        justify-content:center;
        background:#526dd0;
        color:#ffffff;
        border:1px solid #819bff;
        border-radius:12px;
        font-size:22px;
        font-weight:800;
        text-decoration:none;
    `;

    grid.prepend(link);

})();
