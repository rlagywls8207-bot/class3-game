import { supabase } from './config.js';

const ROLE_PAGES = {
    student: './student.html',
    admin: './admin.html',
    display: './display.html'
};


// =========================================
// 이름 기반 로그인
// =========================================

export async function login(loginId, password) {

    const loginName = String(loginId)
        .normalize('NFC')
        .trim();

    password = String(password);

    if (!loginName) {
        throw new Error(
            '이름을 입력하세요.'
        );
    }

    if (!password) {
        throw new Error(
            '비밀번호를 입력하세요.'
        );
    }

    const {
        data: email,
        error: lookupError
    } = await supabase.rpc(
        'resolve_login_email',
        {
            p_login: loginName
        }
    );

    if (lookupError) {

        console.error(lookupError);

        throw new Error(
            '로그인 서버에 연결하지 못했습니다.'
        );

    }

    if (!email) {

        throw new Error(
            '이름 또는 비밀번호가 올바르지 않습니다.'
        );

    }

    const { error } =
        await supabase.auth.signInWithPassword({

            email,
            password

        });

    if (error) {

        throw new Error(
            '이름 또는 비밀번호가 올바르지 않습니다.'
        );

    }

    let profile;

    try {

        profile = await getProfile();

    } catch (error) {

        await supabase.auth.signOut();

        throw error;

    }

    if (!profile || !ROLE_PAGES[profile.role]) {

        await supabase.auth.signOut();

        throw new Error(
            '계정 권한이 등록되지 않았습니다.'
        );

    }

    await redirectByRole(profile.role, loginName);

return profile;

}


// =========================================
// 사용자 정보 조회
// =========================================

export async function getProfile() {

    const { data, error } =
        await supabase.rpc('get_my_profile');

    if (error) {

        console.error(error);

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


export async function redirectByRole(role, loginName = '') {

    let page = ROLE_PAGES[role] || './index.html';

    if (role === 'admin') {

        let isTeacher = loginName === '최성훈';

        try {

            const session = await getSession();

            const userId = session?.user?.id;

            const key = 'class3-teacher-user-id';

            if (userId) {

                if (loginName) {

                    if (isTeacher) {

                        localStorage.setItem(key, userId);

                    } else if (
                        localStorage.getItem(key) === userId
                    ) {

                        localStorage.removeItem(key);

                    }

                } else {

                    isTeacher =
                        localStorage.getItem(key) === userId;

                }

            }

        } catch (error) {

            console.error(error);

        }

        if (isTeacher) {

            page = './teacher.html';

        }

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

    newPassword = String(newPassword);

    const profile = await getProfile();

    if (!profile) {

        throw new Error(
            '로그인이 필요합니다.'
        );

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
