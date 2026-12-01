import { supabase } from './config.js';

const TEAM_COUNT = 4;
const TEAM_SIZE = 7;

export const ABILITIES = [
    { key: 'fitness', label: '체력' },
    { key: 'intelligence', label: '지능' },
    { key: 'extroversion', label: '외향성' },
    { key: 'art', label: '예술감각' },
    { key: 'trend', label: '트렌드 민감도' },
    { key: 'attendance', label: '출석률' }
];

export const TEAM_COLORS = {
    1: '#f47777',
    2: '#689bff',
    3: '#45d49b',
    4: '#e9bd65'
};


// ========================================
// 01. 학생 및 능력치 불러오기
// ========================================

export async function loadTeamData() {

    const [
        studentsResult,
        statsResult,
        teamsResult,
        settingsResult
    ] = await Promise.all([

        supabase
            .from('students')
            .select('*')
            .order('id'),

        supabase
            .from('student_stats')
            .select('*'),

        supabase
            .from('teams')
            .select('*')
            .order('id'),

        supabase
            .from('settings')
            .select('teams_locked')
            .eq('id', 1)
            .single()

    ]);

    for (const result of [
        studentsResult,
        statsResult,
        teamsResult,
        settingsResult
    ]) {

        if (result.error) {
            throw new Error(result.error.message);
        }

    }

    const statsMap = new Map(

        statsResult.data.map(
            s => [s.student_id, s]
        )

    );

    const students = studentsResult.data.map(s => {

        const stats = statsMap.get(s.id);

        return {

            ...s,

            stats: ABILITIES.map(a =>
                Number(stats?.[a.key] ?? 0)
            )

        };

    });

    return {

        students,

        teams: teamsResult.data,

        locked: settingsResult.data.teams_locked

    };

}


// ========================================
// 02. 평균 계산
// ========================================

function mean(values) {

    if (!values.length) return 0;

    return values.reduce(
        (sum, value) => sum + value,
        0
    ) / values.length;

}


// ========================================
// 03. 미응답 능력치 처리
// ========================================

function prepareStats(students) {

    const averages = ABILITIES.map((_, k) => {

        const valid = students
            .map(s => s.stats[k])
            .filter(v =>
                Number.isFinite(v) &&
                v >= 1 &&
                v <= 10
            );

        return valid.length
            ? mean(valid)
            : 5.5;

    });

    return students.map(s => {

        const estimated = s.stats.some(v =>
            !Number.isFinite(v) ||
            v < 1 ||
            v > 10
        );

        return {

            ...s,

            estimated,

            balanceStats: s.stats.map((v, k) =>

                Number.isFinite(v) &&
                v >= 1 &&
                v <= 10

                    ? v
                    : averages[k]

            )

        };

    });

}


// ========================================
// 04. 무작위 배열 섞기
// ========================================

function shuffle(array) {

    const result = [...array];

    for (let i = result.length - 1; i > 0; i--) {

        const j = Math.floor(
            Math.random() * (i + 1)
        );

        [result[i], result[j]] =
            [result[j], result[i]];

    }

    return result;

}


// ========================================
// 05. 팀 편성 검증
// ========================================

function validateAssignments(
    students,
    assignments
) {

    if (students.length !== 28) {

        throw new Error(
            '학생 수가 28명이 아닙니다.'
        );

    }

    if (assignments.length !== students.length) {

        throw new Error(
            '팀 편성 데이터가 올바르지 않습니다.'
        );

    }

    if (assignments.some(t =>

        !Number.isInteger(t) ||
        t < 1 ||
        t > 4

    )) {

        throw new Error(
            '잘못된 팀 번호입니다.'
        );

    }

    for (let t = 1; t <= TEAM_COUNT; t++) {

        const count = assignments.filter(
            x => x === t
        ).length;

        if (count !== TEAM_SIZE) {

            throw new Error(
                `${t}팀의 인원이 7명이 아닙니다.`
            );

        }

    }

}


// ========================================
// 06. 능력치 균형 평가
// ========================================

function createEvaluator(students) {

    const overallMeans = ABILITIES.map(
        (_, k) => mean(
            students.map(
                s => s.balanceStats[k]
            )
        )
    );

    const overallTotal = overallMeans.reduce(
        (sum, value) => sum + value,
        0
    );

    return function evaluate(assignments) {

        const sums = Array.from(

            { length: TEAM_COUNT },

            () => Array(ABILITIES.length).fill(0)

        );

        for (let i = 0; i < students.length; i++) {

            const team = assignments[i] - 1;

            for (let k = 0; k < ABILITIES.length; k++) {

                sums[team][k] +=
                    students[i].balanceStats[k];

            }

        }

        let abilityError = 0;
        let totalError = 0;

        for (let t = 0; t < TEAM_COUNT; t++) {

            let teamTotal = 0;

            for (let k = 0; k < ABILITIES.length; k++) {

                const average =
                    sums[t][k] / TEAM_SIZE;

                abilityError += (
                    average - overallMeans[k]
                ) ** 2;

                teamTotal += average;

            }

            totalError += (
                (teamTotal - overallTotal) /
                ABILITIES.length
            ) ** 2;

        }

        return abilityError + totalError;

    };

}


// ========================================
// 07. 균형 자동 편성
// ========================================

export async function balanceTeams(
    rawStudents,
    onProgress = () => {}
) {

    if (rawStudents.length !== 28) {

        throw new Error(
            '28명의 학생이 필요합니다.'
        );

    }

    if (new Set(
        rawStudents.map(s => s.id)
    ).size !== 28) {

        throw new Error(
            '중복된 학생 번호가 있습니다.'
        );

    }

    if (rawStudents.every(s =>
        s.stats.every(v => v === 0)
    )) {

        throw new Error(
            '등록된 능력치가 없습니다.'
        );

    }

    const students = prepareStats(rawStudents);

    const evaluate = createEvaluator(students);

    const base = Array.from(

        { length: TEAM_COUNT },

        (_, t) => Array(TEAM_SIZE).fill(t + 1)

    ).flat();

    const TRIALS = 100;
    const STEPS = 1500;

    let best = null;
    let bestCost = Infinity;

    for (let trial = 0; trial < TRIALS; trial++) {

        const current = shuffle(base);

        let currentCost = evaluate(current);

        if (currentCost < bestCost) {

            bestCost = currentCost;
            best = [...current];

        }

        for (let step = 0; step < STEPS; step++) {

            const i = Math.floor(
                Math.random() * students.length
            );

            const j = Math.floor(
                Math.random() * students.length
            );

            if (current[i] === current[j]) {
                continue;
            }

            [current[i], current[j]] =
                [current[j], current[i]];

            const nextCost = evaluate(current);

            const temperature =

                0.3 *
                Math.pow(
                    0.003 / 0.3,
                    step / (STEPS - 1)
                );

            const difference =
                nextCost - currentCost;

            const accept =

                difference <= 0 ||

                Math.random() <
                Math.exp(
                    -difference / temperature
                );

            if (accept) {

                currentCost = nextCost;

                if (currentCost < bestCost) {

                    bestCost = currentCost;
                    best = [...current];

                }

            } else {

                [current[i], current[j]] =
                    [current[j], current[i]];

            }

        }

        onProgress(

            Math.round(
                (trial + 1) / TRIALS * 100
            )

        );

        // 모바일 기기에서 화면이 멈추지 않도록
        // 일정 간격으로 브라우저에 제어권 반환

        if (trial % 2 === 0) {

            await new Promise(resolve =>
                setTimeout(resolve, 0)
            );

        }

    }

    validateAssignments(students, best);

    return {

        students: students.map((s, i) => ({

            ...s,

            proposed_team: best[i]

        })),

        balanceError: bestCost

    };

}


// ========================================
// 08. 팀별 편성 결과 계산
// ========================================

export function summarizeTeams(students) {

    const prepared = prepareStats(students);

    return Array.from(

        { length: TEAM_COUNT },

        (_, index) => {

            const teamId = index + 1;

            const members = prepared.filter(s =>

                (s.proposed_team ?? s.team_id)
                === teamId

            );

            const averages = ABILITIES.map(

                (_, k) => mean(

                    members.map(
                        s => s.balanceStats[k]
                    )

                )

            );

            const total = averages.reduce(
                (sum, value) => sum + value,
                0
            );

            return {

                id: teamId,

                color: TEAM_COLORS[teamId],

                members,

                count: members.length,

                averages,

                total,

                estimatedCount: members.filter(
                    s => s.estimated
                ).length

            };

        }

    );

}


// ========================================
// 09. 팀원 교환
// ========================================

export function swapStudents(
    students,
    firstId,
    secondId
) {

    const result = students.map(
        s => ({ ...s })
    );

    const first = result.find(
        s => s.id === firstId
    );

    const second = result.find(
        s => s.id === secondId
    );

    if (!first || !second) {

        throw new Error(
            '학생을 찾을 수 없습니다.'
        );

    }

    const firstTeam =
        first.proposed_team ?? first.team_id;

    const secondTeam =
        second.proposed_team ?? second.team_id;

    first.proposed_team = secondTeam;
    second.proposed_team = firstTeam;

    return result;

}


// ========================================
// 10. 팀 편성 최종 확정
// ========================================

export async function confirmTeams(students) {

    const assignments = students.map(
        s => s.proposed_team ?? s.team_id
    );

    validateAssignments(
        students,
        assignments
    );

    const payload = {};

    students.forEach((s, i) => {

        payload[String(s.id)] = assignments[i];

    });

    const { error } = await supabase.rpc(

        'confirm_teams',

        {
            p_assignments: payload
        }

    );

    if (error) {

        throw new Error(error.message);

    }

    return true;

}


// ========================================
// 11. 팀장 투표 시작
// ========================================

export async function createLeaderPolls() {

    const { error } = await supabase.rpc(

        'create_leader_polls'

    );

    if (error) {

        throw new Error(error.message);

    }

    return true;

}


// ========================================
// 12. 팀 이름 변경
// ========================================

export async function renameTeam(name) {

    const value = String(name).trim();

    if (!value || value.length > 20) {

        throw new Error(
            '팀 이름은 1~20자로 입력하세요.'
        );

    }

    const { error } = await supabase.rpc(

        'rename_team',

        {
            p_name: value
        }

    );

    if (error) {

        throw new Error(error.message);

    }

    return true;

}


// ========================================
// 13. 팀별 누적 전적 불러오기
// ========================================

export async function getTeamStatistics() {

    const { data, error } =
        await supabase.rpc('team_statistics');

    if (error) {

        throw new Error(error.message);

    }

    return data ?? [];

}


// ========================================
// 14. 팀별 출석률 불러오기
// ========================================

export async function getTeamAttendance(day) {

    const parameters = day

        ? { p_day: day }

        : {};

    const { data, error } = await supabase.rpc(

        'team_attendance',

        parameters

    );

    if (error) {

        throw new Error(error.message);

    }

    return data ?? [];

}


// ========================================
// 15. 팀 구성원 조회
// ========================================

export async function getTeamMembers(teamId) {

    const { data, error } = await supabase

        .from('students')

        .select('id,name,team_id')

        .eq('team_id', teamId)

        .order('id');

    if (error) {

        throw new Error(error.message);

    }

    return data ?? [];

}
