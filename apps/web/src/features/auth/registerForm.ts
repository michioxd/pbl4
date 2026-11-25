export interface RegisterForm {
    username: string;
    password: string;
    confirmPassword: string;
    fullName: string;
    email: string;
    phone: string;
}

export const emptyRegisterForm: RegisterForm = {
    username: "",
    password: "",
    confirmPassword: "",
    fullName: "",
    email: "",
    phone: "",
};

/** Mirrors the server's rules for instant feedback; the server stays the authority. */
export function validateRegisterForm(form: RegisterForm): Partial<Record<keyof RegisterForm, string>> {
    const errors: Partial<Record<keyof RegisterForm, string>> = {};
    const username = form.username.trim();
    if (username.length < 3) errors.username = "Tên đăng nhập phải có ít nhất 3 ký tự";
    else if (username.length > 64) errors.username = "Tên đăng nhập tối đa 64 ký tự";
    else if (!/^[a-zA-Z0-9._-]+$/.test(username))
        errors.username = "Tên đăng nhập chỉ gồm chữ không dấu, số và các ký tự . _ -";
    if (form.password.length < 8) errors.password = "Mật khẩu phải có ít nhất 8 ký tự";
    if (form.confirmPassword !== form.password) errors.confirmPassword = "Mật khẩu nhập lại không khớp";
    if (!form.fullName.trim()) errors.fullName = "Vui lòng nhập họ tên";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) errors.email = "Email không hợp lệ";
    if (!/^\+?[0-9]{9,15}$/.test(form.phone.trim())) errors.phone = "Số điện thoại không hợp lệ";
    return errors;
}
