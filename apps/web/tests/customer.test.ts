import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { emptyRegisterForm, validateRegisterForm } from "../src/features/auth/registerForm";
import { newIdempotencyKey, parseTopUpAmount } from "../src/features/customer/wallet";
import { errorMessage } from "../src/shared/format";

const valid = {
    ...emptyRegisterForm,
    username: "khach.hang-1",
    password: "12345678",
    confirmPassword: "12345678",
    fullName: "Nguyễn Văn A",
    email: "a@example.test",
    phone: "0912345678",
};
assert.deepEqual(validateRegisterForm(valid), {});
assert.deepEqual(Object.keys(validateRegisterForm(emptyRegisterForm)).sort(), [
    "email",
    "fullName",
    "password",
    "phone",
    "username",
]);
assert.ok(validateRegisterForm({ ...valid, password: "1234567", confirmPassword: "1234567" }).password);
assert.ok(validateRegisterForm({ ...valid, confirmPassword: "khac" }).confirmPassword);
assert.ok(validateRegisterForm({ ...valid, username: "có dấu" }).username);
assert.ok(validateRegisterForm({ ...valid, email: "khong-hop-le" }).email);
assert.ok(validateRegisterForm({ ...valid, phone: "abc" }).phone);

assert.equal(parseTopUpAmount("50.000").amountVnd, 50_000);
assert.equal(parseTopUpAmount("50,000").amountVnd, 50_000);
assert.ok(parseTopUpAmount("-5000").error);
assert.ok(parseTopUpAmount("12a").error);
assert.ok(parseTopUpAmount("").error);
assert.ok(parseTopUpAmount("999").error);
assert.ok(parseTopUpAmount("100000001").error);
assert.equal(newIdempotencyKey().length, 32);
assert.notEqual(newIdempotencyKey(), newIdempotencyKey());

const zodFailure = Object.assign(new Error('[{"raw":"json"}]'), {
    data: { zodError: { formErrors: [], fieldErrors: { phone: ["Số điện thoại không hợp lệ"] } } },
});
assert.equal(errorMessage(zodFailure), "Số điện thoại không hợp lệ");
assert.equal(errorMessage(new Error("Email đã được sử dụng")), "Email đã được sử dụng");

// Customers get their own shell; staff routes stay behind DashboardLayout.
const app = readFileSync(new URL("../src/app/App.tsx", import.meta.url), "utf8");
const customerBranch = app.slice(app.indexOf('role === "CUSTOMER"'), app.indexOf("<DashboardLayout"));
assert.ok(customerBranch.includes("<CustomerLayout"));
for (const path of ["/me", "/me/vehicles", "/me/wallet", "/me/history"])
    assert.ok(customerBranch.includes(`path="${path}"`));
assert.ok(customerBranch.includes('<Navigate to="/me" replace />'));
assert.ok(!customerBranch.includes('path="/admin"'));
console.log("Customer form, wallet and routing checks passed.");
