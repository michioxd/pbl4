import { z } from "zod";
export declare const customerRouter: import("@trpc/server").TRPCBuiltRouter<
    {
        ctx: import("../../trpc/context.ts").Context;
        meta: object;
        errorShape: {
            message: string;
            data: {
                stack: undefined;
                zodError: z.typeToFlattenedError<any, string> | null;
                code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                httpStatus: number;
                path?: string;
            };
            code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
        };
        transformer: false;
    },
    import("@trpc/server").TRPCDecorateCreateRouterOptions<{
        wallet: import("@trpc/server").TRPCQueryProcedure<{
            input: {
                page?: number | undefined;
            };
            output: {
                balanceVnd: number;
                items: {
                    id: string;
                    type: "TOPUP" | "CHARGE" | "REFUND";
                    amountVnd: number;
                    balanceAfterVnd: number;
                    sessionId: string | null;
                    licensePlate: string | null;
                    createdAt: Date;
                }[];
                total: number;
            };
            meta: object;
        }>;
        topUp: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                idempotencyKey: string;
                amountVnd: number;
            };
            output: {
                transactionId: string;
                balanceVnd: number;
                duplicate: boolean;
            };
            meta: object;
        }>;
        paymentConfig: import("@trpc/server").TRPCQueryProcedure<{
            input: void;
            output: {
                sepayEnabled: boolean;
                bankCode: string | null;
                accountNumber: string | null;
                accountName: string | null;
            };
            meta: object;
        }>;
        createTopUpIntent: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                amountVnd: number;
            };
            output: {
                intentId: string;
                status: "COMPLETED" | "PENDING" | "EXPIRED";
                amountVnd: number;
                code: string;
                qrUrl: string;
                bankCode: string;
                accountNumber: string;
                accountName: string | null;
                expiresAt: string;
                balanceVnd: number | null;
                transactionId: string | null;
            };
            meta: object;
        }>;
        getTopUpIntent: import("@trpc/server").TRPCQueryProcedure<{
            input: {
                intentId: string;
            };
            output: {
                intentId: string;
                status: "COMPLETED" | "PENDING" | "EXPIRED";
                amountVnd: number;
                code: string;
                qrUrl: string;
                bankCode: string;
                accountNumber: string;
                accountName: string | null;
                expiresAt: string;
                balanceVnd: number | null;
                transactionId: string | null;
            };
            meta: object;
        }>;
        myVehicles: import("@trpc/server").TRPCQueryProcedure<{
            input: void;
            output: {
                id: string;
                licensePlate: string;
                vehicleType: "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
                status: "ACTIVE" | "INACTIVE" | "BLACKLISTED";
                createdAt: Date;
            }[];
            meta: object;
        }>;
        addVehicle: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                vehicleType: "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
                licensePlate: string;
            };
            output: {
                id: string;
            };
            meta: object;
        }>;
        updateVehicle: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                id: string;
                vehicleType: "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
                licensePlate: string;
            };
            output: {
                id: string;
            };
            meta: object;
        }>;
        removeVehicle: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                id: string;
            };
            output: {
                ok: boolean;
            };
            meta: object;
        }>;
        mySessions: import("@trpc/server").TRPCQueryProcedure<{
            input: {
                page?: number | undefined;
                activeOnly?: boolean | undefined;
            };
            output: {
                items: {
                    id: string;
                    licensePlate: string;
                    vehicleType: "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
                    entryTime: Date;
                    exitTime: Date | null;
                    status: "PARKED" | "AWAITING_PAYMENT" | "PAID" | "EXITING" | "COMPLETED" | "DISPUTED" | "CANCELLED";
                    finalFeeVnd: number | null;
                    spaceCode: string | null;
                    zoneName: string | null;
                    paymentStatus: "PAID" | "UNPAID";
                }[];
                total: number;
            };
            meta: object;
        }>;
    }>
>;
