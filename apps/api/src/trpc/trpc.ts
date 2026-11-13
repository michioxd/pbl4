import { initTRPC, TRPCError } from "@trpc/server";
import type { Context } from "./context.ts";
import { ZodError } from "zod";

const t = initTRPC.context<Context>().create({
    errorFormatter({ shape, error }) {
        const internal = error.code === "INTERNAL_SERVER_ERROR";
        return {
            ...shape,
            message: internal ? "Đã xảy ra lỗi, vui lòng thử lại" : shape.message,
            data: {
                ...shape.data,
                stack: undefined,
                zodError: error.cause instanceof ZodError ? error.cause.flatten() : null,
            },
        };
    },
});

export const router = t.router;
export const publicProcedure = t.procedure;

export const protectedProcedure = t.procedure.use(({ ctx, next }) => {
    if (!ctx.user) throw new TRPCError({ code: "UNAUTHORIZED", message: "Vui lòng đăng nhập" });
    return next({ ctx: { ...ctx, user: ctx.user } });
});
export const adminProcedure = protectedProcedure.use(({ ctx, next }) => {
    if (ctx.user.role !== "ADMIN") throw new TRPCError({ code: "FORBIDDEN", message: "Không có quyền truy cập" });
    return next({ ctx });
});
// Allow-lists: a role added later gets no staff access until it is listed here.
export const staffProcedure = protectedProcedure.use(({ ctx, next }) => {
    if (ctx.user.role !== "ADMIN" && ctx.user.role !== "OPERATOR" && ctx.user.role !== "VIEWER")
        throw new TRPCError({ code: "FORBIDDEN", message: "Không có quyền truy cập" });
    return next({ ctx });
});
export const operatorProcedure = protectedProcedure.use(({ ctx, next }) => {
    if (ctx.user.role !== "ADMIN" && ctx.user.role !== "OPERATOR")
        throw new TRPCError({ code: "FORBIDDEN", message: "Không có quyền thực hiện thao tác này" });
    return next({ ctx });
});
export const customerProcedure = protectedProcedure.use(({ ctx, next }) => {
    if (ctx.user.role !== "CUSTOMER")
        throw new TRPCError({ code: "FORBIDDEN", message: "Chức năng này chỉ dành cho khách hàng" });
    return next({ ctx });
});
