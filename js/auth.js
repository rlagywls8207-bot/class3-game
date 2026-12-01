import { supabase } from './config.js';

const DOMAIN = 'class3-game.example';

const ROLE_PAGES = {

    student: './student.html',

    admin: './admin.html',

    display: './display.html'

};


// =========================================
// 로그인
// =========================================

export async function login(loginId, password) {

    loginId = String(loginId)
        .trim()
        .toLowerCase();

    password = String(password);

    if (/^\d{1,2}$/.test(loginId)) {

        loginId = loginId.padStart(2, '0');

    }

    const studentNumber = Number(loginId);

    const validStudent =
        /^\d{2}$/.test(loginId) &&
        studentNumber >= 1 &&
        studentNumber <= 29 &&
        studentNumber !== 7;

    const validStaff =
        loginId === 'admin' ||
        loginId === 'display';

    if (!validStudent && !validStaff) {

        throw new Error(
            '올바른 학번 또는 계정을 입력하세요.'
        );

    }

    const email = `${loginId}@${DOMAIN}`;

    const { error } =
        await supabase.auth.signInWithPassword({

            email,

            password

        });

    if (error) {

        throw new Error(
            '계정 또는 비밀번호가 올바르지 않습니다.'
        );

    }

    const profile = await getProfile();

    if (!profile) {

        await supabase.auth.signOut();

        throw new Error(
            '등록되지 않은 계정입니다.'
        );

    }

    redirectByRole(profile.role);

    return profile;

}


// =========================================
// 사용자 정보 조회
// =========================================

export async function getProfile() {

    const { data, error } =
        await supabase.rpc('get_my_profile');

    if (error) {

        throw new Error(
            '사용자 정보를 불러오지 못했습니다.'
        );

    }

    return data?.[0] ?? null;

}


// =========================================
// 로그인 상태 확인
// =========================================

export async function getSession() {

    const { data, error } =
        await supabase.auth.getSession();

    if (error) {

        return null;

    }

    return data.session;

}


// =========================================
// 역할별 화면 이동
// =========================================

export function redirectByRole(role) {

    const page = ROLE_PAGES[role];

    if (!page) {

        window.location.replace('./index.html');

        return;

    }

    window.location.replace(page);

}


// =========================================
// 화면 접근 권한 확인
// =========================================

export async function requireRole(
    allowedRoles
) {

    if (!Array.isArray(allowedRoles)) {

        allowedRoles = [allowedRoles];

    }

    try {

        const session = await getSession();

        if (!session) {

            window.location.replace('./index.html');

            return null;

        }

        const profile = await getProfile();

        if (!profile) {

            await logout();

            return null;

        }

        if (!allowedRoles.includes(profile.role)) {

            redirectByRole(profile.role);

            return null;

        }

        return profile;

    } catch (error) {

        console.error(error);

        window.location.replace('./index.html');

        return null;

    }

}


// =========================================
// 로그아웃
// =========================================

export async function logout() {

    const { error } =
        await supabase.auth.signOut();

    if (error) {

        throw new Error(
            '로그아웃하지 못했습니다.'
        );

    }

    window.location.replace('./index.html');

}


// =========================================
// 비밀번호 변경
// =========================================

export async function changePassword(
    newPassword
) {

    const profile = await getProfile();

    if (!profile) {

        throw new Error('로그인이 필요합니다.');

    }

    if (
        profile.role === 'student' &&
        !/^\d{6}$/.test(newPassword)
    ) {

        throw new Error(
            'PIN은 숫자 6자리여야 합니다.'
        );

    }

    if (
        profile.role !== 'student' &&
        newPassword.length < 12
    ) {

        throw new Error(
            '비밀번호는 12자리 이상이어야 합니다.'
        );

    }

    const { error } =
        await supabase.auth.updateUser({

            password: newPassword

        });

    if (error) {

        throw new Error(error.message);

    }

    return true;

}


// =========================================
// 로그인 상태 변화 감지
// =========================================

export function watchAuth() {

    return supabase.auth.onAuthStateChange(
        (event) => {

            if (event === 'SIGNED_OUT') {

                window.location.replace(
                    './index.html'
                );

            }

        }
    );

}
