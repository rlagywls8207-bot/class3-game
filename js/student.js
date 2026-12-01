import { supabase } from './config.js';

import {
    requireRole,
    getProfile,
    logout,
    changePassword
} from './auth.js';

import {
    TEAM_COLORS,
    getTeamStatistics,
    getTeamMembers,
    renameTeam
} from './teams.js';

const $ = id => document.getElementById(id);

const state = {

    profile: null,

    points: null,

    ranking: [],

    students: [],

    teams: [],

    teamStats: [],

    games: [],

    results: [],

    participants: [],

    attendance: [],

    transactions: [],

    polls: [],

    votes: [],

    draws: [],

    drawSessions: [],

    page: 'home',

    loading: false,

    pendingRefresh: false

};

let realtimeChannel = null;
let refreshTimer = null;
let toastTimer = null;


// ========================================
// 01. 공통 유틸리티
// ========================================

const ATTENDANCE_LABELS = {

    present: '출석',
    late: '지각',
    early: '조퇴',
    late_early: '지각 및 조퇴',
    absent: '결석'

};

const GAME_STATUS = {

    planned: '진행 예정',
    running: '진행 중',
    finished: '진행 완료'

};

const POINT_SOURCES = {

    attendance: '출석 포인트',
    game: '게임 포인트',
    mvp: 'MVP 포인트',
    teacher: '추가 포인트'

};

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

function today() {

    return new Intl.DateTimeFormat('en-CA', {

        timeZone: 'Asia/Seoul',

        year: 'numeric',
        month: '2-digit',
        day: '2-digit'

    }).format(new Date());

}

function formatDate(value) {

    if (!value) return '';

    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {

        return value.replace(/-/g, '.');

    }

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {

        return String(value);

    }

    return new Intl.DateTimeFormat('ko-KR', {

        timeZone: 'Asia/Seoul',

        year: 'numeric',
        month: '2-digit',
        day: '2-digit'

    }).format(date);

}

function studentName(id) {

    const student = state.students.find(
        s => s.id === id
    );

    return student

        ? `${studentNumber(student.id)} ${student.name}`

        : '학생';

}

function gameName(id) {

    return state.games.find(
        g => g.id === id
    )?.title ?? '게임';

}

function empty(message) {

    return `
        <p class="empty">
            ${esc(message)}
        </p>
    `;

}

function setText(id, value) {

    const element = $(id);

    if (element) {

        element.textContent = value;

    }

}

function unwrap(result) {

    if (result.error) {

        throw new Error(result.error.message);

    }

    return result.data ?? [];

}


// ========================================
// 02. 알림 및 오류 처리
// ========================================

function toast(message) {

    clearTimeout(toastTimer);

    $('toast').textContent = message;
    $('toast').hidden = false;

    toastTimer = setTimeout(() => {

        $('toast').hidden = true;

    }, 2500);

}

function showError(message) {

    $('globalError').textContent = message;
    $('globalError').hidden = false;

}

function clearError() {

    $('globalError').textContent = '';
    $('globalError').hidden = true;

}

function dialogError(id, message) {

    $(id).textContent = message;
    $(id).hidden = !message;

}


// ========================================
// 03. 메뉴 전환
// ========================================

function showPage(page) {

    const target = $(`page-${page}`);

    if (!target) return;

    state.page = page;

    document.querySelectorAll('.student-page')
        .forEach(element => {

            element.classList.toggle(

                'active',

                element.id === `page-${page}`

            );

        });

    document.querySelectorAll(
        '#bottomNav button'
    ).forEach(button => {

        button.classList.toggle(

            'active',

            button.dataset.page === page

        );

    });

    window.scrollTo(0, 0);

}

function showHistory(type) {

    document.querySelectorAll('.history-tab')
        .forEach(button => {

            button.classList.toggle(

                'active',

                button.dataset.history === type

            );

        });

    document.querySelectorAll('.history-panel')
        .forEach(panel => {

            panel.classList.toggle(

                'active',

                panel.id === `history-${type}`

            );

        });

}

function openDialog(id) {

    $(id).hidden = false;

}

function closeDialog(id) {

    $(id).hidden = true;

}


// ========================================
// 04. 데이터베이스 조회
// ========================================

async function loadData() {

    const profile = await getProfile();

    if (!profile || profile.role !== 'student') {

        throw new Error(
            '학생 계정으로 로그인해주세요.'
        );

    }

    const id = profile.student_id;

    const [

        pointsResult,

        rankingResult,

        studentsResult,

        teamsResult,

        teamStats,

        gamesResult,

        resultsResult,

        participantsResult,

        attendanceResult,

        transactionsResult,

        pollsResult,

        votesResult,

        drawsResult

    ] = await Promise.all([

        supabase.rpc('my_points'),

        supabase.rpc('leaderboard'),

        supabase
            .from('students')
            .select('id,name,team_id')
            .order('id'),

        supabase
            .from('teams')
            .select('id,name,leader')
            .order('id'),

        getTeamStatistics(),

        supabase
            .from('games')
            .select('id,title,day,kind,category,status')
            .order('day', { ascending: false })
            .order('id', { ascending: false }),

        supabase
            .from('game_results')
            .select('game_id,team_id,rank,points'),

        supabase
            .from('game_participants')
            .select('game_id,student_id')
            .eq('student_id', id),

        supabase
            .from('attendance')
            .select('day,student_id,status')
            .eq('student_id', id)
            .order('day', { ascending: false }),

        supabase
            .from('point_transactions')
            .select('*')
            .eq('student_id', id)
            .order('created_at', {
                ascending: false
            }),

        supabase
            .from('polls')
            .select('*')
            .order('id', { ascending: false }),

        supabase
            .from('votes')
            .select('poll_id,voter,candidate')
            .eq('voter', id),

        supabase
            .from('draw_results')
            .select('*')
            .eq('student_id', id)
            .order('id', { ascending: false })

    ]);

    const points = unwrap(pointsResult);

    const nextState = {

        profile,

        points: Array.isArray(points)

            ? points[0] ?? {}

            : points,

        ranking: unwrap(rankingResult),

        students: unwrap(studentsResult),

        teams: unwrap(teamsResult),

        teamStats,

        games: unwrap(gamesResult),

        results: unwrap(resultsResult),

        participants: unwrap(participantsResult),

        attendance: unwrap(attendanceResult),

        transactions: unwrap(transactionsResult),

        polls: unwrap(pollsResult),

        votes: unwrap(votesResult),

        draws: unwrap(drawsResult),

        drawSessions: []

    };

    const sessionIds = [

        ...new Set(

            nextState.draws

                .map(d => d.session_id)

                .filter(id => id != null)

        )

    ];

    if (sessionIds.length) {

        const sessionsResult = await supabase

            .from('draw_sessions')

            .select('id,title,kind,created_at')

            .in('id', sessionIds);

        if (!sessionsResult.error) {

            nextState.drawSessions =
                sessionsResult.data ?? [];

        }

    }

    Object.assign(state, nextState);

}


// ========================================
// 05. 기본 프로필 표시
// ========================================

function renderProfile() {

    const profile = state.profile;

    const name =

        `${studentNumber(profile.student_id)} ` +

        `${profile.student_name}`;

    setText('profileName', name);

    setText('settingsAccount', name);

    setText(

        'profileTeam',

        profile.team_name ?? '팀 미정'

    );

    $('profileTeam').style.color =

        TEAM_COLORS[profile.team_id] ??

        'var(--muted)';

}


// ========================================
// 06. 개인 포인트 및 순위
// ========================================

function renderPoints() {

    const points = state.points ?? {};

    setText(

        'totalPoints',

        formatNumber(points.total_points)

    );

    setText(

        'attendancePoints',

        formatNumber(points.attendance_points)

    );

    setText(

        'gamePoints',

        formatNumber(points.game_points)

    );

    setText(

        'mvpPoints',

        formatNumber(points.mvp_points)

    );

    setText(

        'teacherPoints',

        formatNumber(points.teacher_points)

    );

    setText(

        'gamesPlayed',

        formatNumber(points.games_played)

    );

    setText(

        'mvpCount',

        formatNumber(points.mvp_count)

    );

    const me = state.ranking.find(

        row => row.student_id ===
            state.profile.student_id

    );

    setText(

        'myRank',

        me ? `${me.rank}위` : '-'

    );

}

function renderRanking() {

    const ranking = [...state.ranking]

        .sort((a, b) =>

            number(a.rank) - number(b.rank) ||

            a.student_id - b.student_id

        )

        .filter(row => number(row.rank) <= 5)

        .slice(0, 5);

    $('rankingList').innerHTML =

        ranking.length

        ? ranking.map(row => {

            const isMe =

                row.student_id ===
                state.profile.student_id;

            return `

                <div class="ranking-row
                    ${isMe ? 'me' : ''}">

                    <span class="rank-number
                        ${number(row.rank) === 1
                            ? 'first'
                            : ''}">

                        ${esc(row.rank)}

                    </span>

                    <span class="ranking-name">

                        ${esc(studentNumber(
                            row.student_id
                        ))}

                        ${esc(row.name)}

                        ${isMe ? ' (나)' : ''}

                    </span>

                    <span class="ranking-points">

                        ${formatNumber(row.points)} P

                    </span>

                </div>

            `;

        }).join('')

        : empty('아직 순위 정보가 없습니다.');

}


// ========================================
// 07. 오늘의 출석
// ========================================

function renderTodayAttendance() {

    const record = state.attendance.find(

        a => a.day === today()

    );

    const element = $('myAttendance');

    element.textContent = record

        ? ATTENDANCE_LABELS[record.status]

        : '미확인';

    const colors = {

        present: 'var(--green)',

        late: 'var(--yellow)',

        early: 'var(--yellow)',

        late_early: 'var(--yellow)',

        absent: 'var(--red)'

    };

    element.style.color =

        colors[record?.status] ??

        'var(--muted)';

}


// ========================================
// 08. 오늘의 게임
// ========================================

function renderTodayGames() {

    setText('todayDate', formatDate(today()));

    const games = state.games.filter(

        g => g.day === today()

    );

    $('todayGames').innerHTML =

        games.length

        ? games.map(game => `

            <div class="game-card">

                <div class="row between">

                    <small>

                        ${game.kind === 'cleaning'

                            ? '청소 게임'

                            : '포인트 게임'}

                    </small>

                    <span class="badge">

                        ${esc(
                            GAME_STATUS[game.status]
                        )}

                    </span>

                </div>

                <div class="game-title">

                    ${esc(game.title)}

                </div>

            </div>

        `).join('')

        : empty('예정된 게임이 없습니다.');

}


// ========================================
// 09. 팀 정보
// ========================================

function renderTeam() {

    const profile = state.profile;

    const team = state.teams.find(

        t => t.id === profile.team_id

    );

    const stats = state.teamStats.find(

        t => t.team_id === profile.team_id

    );

    const members = state.students.filter(

        s => profile.team_id != null &&

            s.team_id === profile.team_id

    );

    const isLeader =

        team?.leader === profile.student_id;

    $('teamBanner').style.setProperty(

        '--team',

        TEAM_COLORS[profile.team_id] ??

        'var(--accent)'

    );

    setText(

        'myTeamName',

        team?.name ?? '팀 미정'

    );

    setText(

        'teamLeader',

        team?.leader

            ? `팀장 · ${studentName(team.leader)}`

            : '팀장 미정'

    );

    $('leaderBadge').hidden = !isLeader;

    $('renameTeamButton').hidden = !isLeader;

    setText(

        'teamGamePoints',

        formatNumber(stats?.game_points)

    );

    setText(

        'teamMemberPoints',

        formatNumber(stats?.member_points)

    );

    setText('teamWins', number(stats?.wins));

    setText(

        'teamSecond',

        number(stats?.second_places)

    );

    setText(

        'teamThird',

        number(stats?.third_places)

    );

    setText(

        'teamFourth',

        number(stats?.fourth_places)

    );

    setText(

        'teamMemberCount',

        `${members.length}명`

    );

    $('teamMembers').innerHTML =

        members.length

        ? members.map(member => {

            const isMe =

                member.id === profile.student_id;

            const leader =

                member.id === team?.leader;

            return `

                <div class="member-card
                    ${isMe ? 'me' : ''}">

                    <div class="row between">

                        <span class="member-number">

                            ${studentNumber(member.id)}

                        </span>

                        ${leader

                            ? `<span class="leader-label">
                                   팀장
                               </span>`

                            : ''}

                    </div>

                    <div class="member-name">

                        ${esc(member.name)}

                        ${isMe ? ' (나)' : ''}

                    </div>

                </div>

            `;

        }).join('')

        : empty('아직 팀이 편성되지 않았습니다.');

    renderTeamGameHistory();

}


// ========================================
// 10. 팀 경기 기록
// ========================================

function renderTeamGameHistory() {

    const teamId = state.profile.team_id;

    const records = state.games

        .filter(game =>

            game.status === 'finished'

        )

        .map(game => ({

            game,

            result: state.results.find(

                r => r.game_id === game.id &&

                    r.team_id === teamId

            )

        }))

        .filter(row => row.result);

    $('teamGameHistory').innerHTML =

        records.length

        ? records.map(({ game, result }) => `

            <div class="game-card">

                <div class="row between">

                    <strong>

                        ${esc(game.title)}

                    </strong>

                    <span class="badge">

                        ${esc(result.rank)}위

                    </span>

                </div>

                <div class="row between"
                     style="margin-top:10px">

                    <small>

                        ${formatDate(game.day)}

                    </small>

                    <strong>

                        ${formatNumber(result.points)} P

                    </strong>

                </div>

            </div>

        `).join('')

        : empty('팀 경기 기록이 없습니다.');

}


// ========================================
// 11. 투표 가능 여부
// ========================================

function canVote(poll) {

    if (!poll.open || poll.needs_restart) return false;

    if (
        !poll.ends_at ||
        Date.now() >= Date.parse(poll.ends_at)
    ) return false;

    if (

        poll.team_id !==
        state.profile.team_id

    ) return false;

    if (poll.kind === 'leader') {

        return true;

    }

    if (poll.kind === 'mvp') {

        return state.participants.some(

            p => p.game_id === poll.game_id

        );

    }

    return false;

}

function pollTitle(poll) {

    return poll.kind === 'leader'

        ? '팀장 선출 투표'

        : `${gameName(poll.game_id)} MVP 투표`;

}


// ========================================
// 12. 투표 화면
// ========================================

function renderVotes() {

    const polls = state.polls.filter(

        p => p.team_id === state.profile.team_id

    );

    const active = polls.filter(

        p => p.open

    );

    const closed = polls.filter(

        p => !p.open

    );

    const members = state.students.filter(

        s => state.profile.team_id != null &&

            s.team_id === state.profile.team_id

    );

    $('activePolls').innerHTML =

        active.length

        ? active.map(poll => {

            const previousVote = state.votes.find(

                v => v.poll_id === poll.id

            );

            const eligible = canVote(poll);

            return `

                <div class="vote-card">

                    <div class="row between">

                        <strong>

${esc(pollTitle(poll))}

<span
    data-vote-countdown="${poll.id}"
    style="display:block;
           color:#f59e0b;
           font-size:22px;
           margin-top:6px">

    ${poll.round_number ?? 1}차 투표

</span>
                        </strong>

                        <span class="badge">

                            ${previousVote

                                ? '투표 완료'

                                : '투표 중'}

                        </span>

                    </div>

                    <p class="vote-description"
                       style="margin-top:10px">

                        ${eligible

                            ? '후보를 선택하세요. 투표 종료 전까지 변경할 수 있습니다.'

                            : '이번 투표의 참여 대상이 아닙니다.'}

                    </p>

                    ${eligible ? `

                        <div class="vote-candidates">

${members.filter(member =>

    (state.pollCandidates?.[poll.id] ?? [])
        .some(id => Number(id) === Number(member.id))

).map(member => `
                                <button

                                    class="vote-candidate
                                    ${previousVote?.candidate
                                        === member.id
                                        ? 'selected'
                                        : ''}"

                                    data-poll="${esc(poll.id)}"

                                    data-candidate="${member.id}">

                                    ${esc(studentNumber(
                                        member.id
                                    ))}

                                    ${esc(member.name)}

                                    ${member.id ===
                                        state.profile.student_id

                                        ? ' (나)'

                                        : ''}

                                </button>

                            `).join('')}

                        </div>

                    ` : ''}

                </div>

            `;

        }).join('')

        : empty('진행 중인 투표가 없습니다.');

    $('closedPolls').innerHTML =

        closed.length

        ? closed.map(poll => `

            <div class="vote-card">

                <small>

                    ${esc(pollTitle(poll))}

                </small>

                <div class="row between"
                     style="margin-top:12px">

                    <strong>

                        ${poll.winner

                            ? esc(studentName(poll.winner))

                            : '선정 결과 없음'}

                    </strong>

                    <span class="badge">

                        ${poll.kind === 'mvp'

                            ? 'MVP'

                            : '팀장'}

                    </span>

                </div>

            </div>

        `).join('')

        : empty('종료된 투표가 없습니다.');

    const available = active.filter(canVote);

    const unvoted = available.filter(

        p => !state.votes.some(

            v => v.poll_id === p.id

        )

    );

    $('voteNotice').hidden = !available.length;

    setText(

        'voteNoticeText',

        unvoted.length

            ? `참여하지 않은 투표 ${unvoted.length}개`

            : '진행 중인 투표에 모두 참여했습니다.'

    );

}


// ========================================
// 13. 투표 제출
// ========================================

async function submitVote(pollId, candidateId) {

    const poll = state.polls.find(

        p => String(p.id) === String(pollId)

    );

    if (!poll || !canVote(poll)) {

        toast('참여할 수 없는 투표입니다.');

        return;

    }

    const candidate = studentName(candidateId);

    if (!confirm(

        `${candidate} 학생에게 투표할까요?`

    )) return;

    const buttons = document.querySelectorAll(

        '.vote-candidate'

    );

    buttons.forEach(b => b.disabled = true);

    try {

        const { error } = await supabase.rpc(

            'cast_vote',

            {

                p_poll: pollId,

                p_candidate: candidateId

            }

        );

        if (error) {

            throw error;

        }

        toast('투표가 완료되었습니다.');

        await refresh();

    } catch (error) {

        console.error(error);

        toast(

            '투표할 수 없습니다. ' +

            '투표 종료 여부와 참여 자격을 확인해주세요.'

        );

    } finally {

        buttons.forEach(b => b.disabled = false);

    }

}


// ========================================
// 14. 포인트 변동 기록
// ========================================

function renderPointHistory() {

    $('pointHistory').innerHTML =

        state.transactions.length

        ? state.transactions.map(record => {

            const amount = number(record.amount);

            const title =

                record.reason ||

                POINT_SOURCES[record.source] ||

                '포인트 변동';

            return `

                <div class="history-row">

                    <div class="history-info">

                        <div class="history-title">

                            ${esc(title)}

                        </div>

                        <div class="history-date">

                            ${formatDate(record.created_at)}

                            ·

                            ${esc(
                                POINT_SOURCES[record.source]
                                ?? ''
                            )}

                        </div>

                    </div>

                    <div class="history-amount
                        ${amount > 0
                            ? 'positive'
                            : amount < 0
                                ? 'negative'
                                : ''}">

                        ${amount > 0 ? '+' : ''}

                        ${formatNumber(amount)} P

                    </div>

                </div>

            `;

        }).join('')

        : empty('포인트 기록이 없습니다.');

}


// ========================================
// 15. 개인 게임 참여 기록
// ========================================

function renderMyGameHistory() {

    const participated = new Set(

        state.participants.map(p => p.game_id)

    );

    const records = state.games.filter(

        game => participated.has(game.id)

    );

    $('myGameHistory').innerHTML =

        records.length

        ? records.map(game => {

            const result = state.results.find(

                r => r.game_id === game.id &&

                    r.team_id === state.profile.team_id

            );

            const mvp = state.polls.some(

                p => p.kind === 'mvp' &&

                    p.game_id === game.id &&

                    p.winner === state.profile.student_id

            );

            return `

                <div class="history-row">

                    <div class="history-info">

                        <div class="history-title">

                            ${esc(game.title)}

                            ${mvp

                                ? '<span class="gold"> ★ MVP</span>'

                                : ''}

                        </div>

                        <div class="history-date">

                            ${formatDate(game.day)}

                            ·

                            ${game.kind === 'cleaning'

                                ? '청소 게임'

                                : '포인트 게임'}

                        </div>

                    </div>

                    <div style="text-align:right">

                        <strong>

                            ${result

                                ? `${esc(result.rank)}위`

                                : esc(GAME_STATUS[game.status])}

                        </strong>

                        ${result && game.kind === 'point'

                            ? `<div class="positive"
                                    style="margin-top:5px">

                                   +${formatNumber(
                                       result.points
                                   )} P

                               </div>`

                            : ''}

                    </div>

                </div>

            `;

        }).join('')

        : empty('게임 참여 기록이 없습니다.');

}


// ========================================
// 16. 개인 출석 기록
// ========================================

function renderAttendanceHistory() {

    $('attendanceHistory').innerHTML =

        state.attendance.length

        ? state.attendance.map(record => {

            const points =

                record.status === 'present'

                    ? 10

                    : record.status === 'absent'

                        ? 0

                        : 5;

            return `

                <div class="history-row">

                    <div class="history-info">

                        <div class="history-title">

                            ${formatDate(record.day)}

                        </div>

                        <div class="history-date">

                            ${esc(
                                ATTENDANCE_LABELS[
                                    record.status
                                ]
                            )}

                        </div>

                    </div>

                    <div class="history-amount
                        ${points > 0 ? 'positive' : ''}">

                        ${points > 0 ? '+' : ''}

                        ${points} P

                    </div>

                </div>

            `;

        }).join('')

        : empty('출석 기록이 없습니다.');

}


// ========================================
// 17. 개인 뽑기 결과
// ========================================

function renderDraws() {

    $('drawResults').innerHTML =

        state.draws.length

        ? state.draws.map(draw => {

            const session = state.drawSessions.find(

                s => s.id === draw.session_id

            );

            const blank =

                ['꽝', '미당첨'].includes(

                    String(draw.result).trim()

                );

            return `

                <div class="draw-card">

                    <div class="row between">

                        <strong>

                            ${esc(
                                session?.title
                                ?? '개인 뽑기'
                            )}

                        </strong>

                        <small>

                            ${formatDate(
                                draw.created_at ??
                                session?.created_at
                            )}

                        </small>

                    </div>

                    <div class="draw-result"
                         style="${blank

                            ? 'color:var(--muted)'

                            : ''}">

                        ${esc(draw.result)}

                    </div>

                </div>

            `;

        }).join('')

        : empty('아직 뽑기 결과가 없습니다.');

}


// ========================================
// 18. 전체 화면 갱신
// ========================================

function renderAll() {

    renderProfile();

    renderPoints();

    renderRanking();

    renderTodayAttendance();

    renderTodayGames();

    renderTeam();

    renderVotes();

    renderPointHistory();

    renderMyGameHistory();

    renderAttendanceHistory();

    renderDraws();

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

            '잠시 후 다시 시도해주세요.'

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
// 19. 실시간 데이터 동기화
// ========================================

function subscribeRealtime() {

    if (realtimeChannel) {

        supabase.removeChannel(realtimeChannel);

    }

    realtimeChannel = supabase.channel(

        `student-live-${state.profile.student_id}`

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

            () => scheduleRefresh()

        );

    });

    realtimeChannel.subscribe(status => {

        if (status === 'SUBSCRIBED') {

            scheduleRefresh();

        }

        if (

            status === 'CHANNEL_ERROR' ||

            status === 'TIMED_OUT'

        ) {

            console.warn(

                '실시간 연결 상태:', status

            );

        }

    });

}


// ========================================
// 20. 팀 이름 변경
// ========================================

async function submitTeamName(event) {

    event.preventDefault();

    dialogError('teamNameError', '');

    const name = $('newTeamName').value.trim();

    if (!name || name.length > 20) {

        dialogError(

            'teamNameError',

            '팀 이름을 1~20자로 입력해주세요.'

        );

        return;

    }

    const button = event.target.querySelector(

        '[type="submit"]'

    );

    button.disabled = true;

    try {

        await renameTeam(name);

        closeDialog('teamNameDialog');

        toast('팀 이름이 변경되었습니다.');

        await refresh();

    } catch (error) {

        dialogError(

            'teamNameError',

            error.message ||

            '팀 이름을 변경할 수 없습니다.'

        );

    } finally {

        button.disabled = false;

    }

}


// ========================================
// 21. 개인 PIN 변경
// ========================================

async function submitPin(event) {

    event.preventDefault();

    dialogError('pinError', '');

    const pin = $('newPin').value;

    const confirmPin = $('confirmPin').value;

    if (!/^\d{6}$/.test(pin)) {

        dialogError(

            'pinError',

            'PIN은 숫자 6자리여야 합니다.'

        );

        return;

    }

    if (pin !== confirmPin) {

        dialogError(

            'pinError',

            '두 PIN이 일치하지 않습니다.'

        );

        return;

    }

    const button = event.target.querySelector(

        '[type="submit"]'

    );

    button.disabled = true;

    try {

        await changePassword(pin);

        $('newPin').value = '';

        $('confirmPin').value = '';

        closeDialog('pinDialog');

        toast('PIN이 변경되었습니다.');

    } catch (error) {

        dialogError(

            'pinError',

            error.message ||

            'PIN을 변경할 수 없습니다.'

        );

    } finally {

        button.disabled = false;

    }

}


// ========================================
// 22. 버튼 및 메뉴 이벤트
// ========================================

function bindEvents() {

    document.querySelectorAll(

        '#bottomNav button'

    ).forEach(button => {

        button.addEventListener(

            'click',

            () => showPage(button.dataset.page)

        );

    });

    document.querySelectorAll('[data-go]')

        .forEach(button => {

            button.addEventListener(

                'click',

                () => showPage(button.dataset.go)

            );

        });

    document.querySelectorAll('.history-tab')

        .forEach(button => {

            button.addEventListener(

                'click',

                () => showHistory(
                    button.dataset.history
                )

            );

        });

    document.querySelectorAll('[data-close]')

        .forEach(button => {

            button.addEventListener(

                'click',

                () => closeDialog(
                    button.dataset.close
                )

            );

        });

    document.querySelectorAll('.dialog')

        .forEach(dialog => {

            dialog.addEventListener(

                'click',

                event => {

                    if (event.target === dialog) {

                        closeDialog(dialog.id);

                    }

                }

            );

        });

    $('settingsButton').addEventListener(

        'click',

        () => openDialog('settingsDialog')

    );

    $('refreshButton').addEventListener(

        'click',

        async () => {

            closeDialog('settingsDialog');

            await refresh();

            if ($('globalError').hidden) {

                toast('데이터를 새로고침했습니다.');

            }

        }

    );

    $('changePinButton').addEventListener(

        'click',

        () => {

            closeDialog('settingsDialog');

            $('newPin').value = '';

            $('confirmPin').value = '';

            dialogError('pinError', '');

            openDialog('pinDialog');

        }

    );

    $('renameTeamButton').addEventListener(

        'click',

        () => {

            $('newTeamName').value =

                state.profile.team_name ?? '';

            dialogError('teamNameError', '');

            openDialog('teamNameDialog');

        }

    );

    $('logoutButton').addEventListener(

        'click',

        async () => {

            if (!confirm('로그아웃할까요?')) {

                return;

            }

            try {

                await logout();

            } catch (error) {

                toast('로그아웃에 실패했습니다.');

            }

        }

    );

    $('pinForm').addEventListener(

        'submit',

        submitPin

    );

    $('teamNameForm').addEventListener(

        'submit',

        submitTeamName

    );

    $('activePolls').addEventListener(

        'click',

        event => {

            const button = event.target.closest(

                '[data-poll][data-candidate]'

            );

            if (!button || button.disabled) {

                return;

            }

            submitVote(

                button.dataset.poll,

                Number(button.dataset.candidate)

            );

        }

    );

    document.addEventListener(

        'visibilitychange',

        () => {

            if (!document.hidden) {

                scheduleRefresh();

            }

        }

    );

    window.addEventListener(

        'online',

        () => scheduleRefresh()

    );

}


// ========================================
// 23. 개인용 화면 시작
// ========================================

async function initialize() {

    try {

        await requireRole(['student']);

        const profile = await getProfile();

        if (!profile || profile.role !== 'student') {

            window.location.replace('./index.html');

            return;

        }

        state.profile = profile;

        bindEvents();

        await loadData();

        renderAll();

        $('loadingScreen').hidden = true;

        $('studentApp').hidden = false;

        $('bottomNav').hidden = false;

        subscribeRealtime();

        // 다른 학생의 점수 변경 등
        // RLS 때문에 실시간 이벤트를 받지 못하는
        // 데이터도 주기적으로 다시 조회한다.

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

            '개인 정보를 불러오지 못했습니다.'

        );

        const spinner = document.querySelector(

            '.loading-circle'

        );

        if (spinner) {

            spinner.hidden = true;

        }

        const retry = document.createElement(

            'button'

        );

        retry.textContent = '다시 시도';

        retry.addEventListener(

            'click',

            () => window.location.reload()

        );

        const back = document.createElement(

            'button'

        );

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
// 실시간 투표 및 결선 동기화
// ========================================

let timedVoteBusy = false;

let timedVoteSignature = '';

async function syncTimedVotes() {

    if (
        !state.profile ||
        timedVoteBusy ||
        state.loading ||
        document.hidden
    ) return;

    timedVoteBusy = true;

    try {

        const { data: polls, error } =
            await supabase
                .from('polls')
                .select('*')
                .order('id', {
                    ascending: false
                });

        if (error) throw error;

        const { data: votes, error: voteError } =
            await supabase
                .from('votes')
                .select('poll_id,voter,candidate')
                .eq(
                    'voter',
                    state.profile.student_id
                );

        if (voteError) throw voteError;

        const signature = JSON.stringify([
            polls,
            votes
        ]);

        if (signature !== timedVoteSignature) {

            const candidates = {};

            await Promise.all(

                polls.filter(poll =>

                    poll.open && canVote(poll)

                ).map(async poll => {

                    const { data, error } =
                        await supabase.rpc(

                            'get_poll_candidates',

                            {
                                p_poll: poll.id
                            }

                        );

                    if (!error) {

                        candidates[poll.id] =
                            (data ?? []).map(
                                row => row.student_id
                            );

                    }

                })

            );

            state.polls = polls;

            state.votes = votes;

            state.pollCandidates = candidates;

            timedVoteSignature = signature;

            renderVotes();

        }

    } catch (error) {

        console.error('투표 동기화 오류', error);

    } finally {

        timedVoteBusy = false;

    }

}


function updateVoteCountdowns() {

    document.querySelectorAll(
        '[data-vote-countdown]'
    ).forEach(element => {

        const poll = state.polls.find(p =>

            String(p.id) ===
            element.dataset.voteCountdown

        );

        if (!poll) return;

        const remaining = Math.max(

            0,

            Math.ceil(

                (Date.parse(poll.ends_at) -
                 Date.now()) / 1000

            )

        );

        element.textContent =

            `${poll.round_number ?? 1}차 투표 · ` +

            `${remaining || 0}초`;

        if (remaining <= 0) {

            element.textContent = '집계 중...';

            document.querySelectorAll(

                `[data-poll="${poll.id}"]`

            ).forEach(button => {

                button.disabled = true;

            });

        }

    });

}


setInterval(syncTimedVotes, 1500);

setInterval(updateVoteCountdowns, 250);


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
