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
export const operatorProcedure = protectedProcedure.use(({ ctx, next }) => {
    if (ctx.user.role === "VIEWER")
        throw new TRPCError({ code: "FORBIDDEN", message: "Không có quyền thực hiện thao tác này" });
    return next({ ctx });
});
