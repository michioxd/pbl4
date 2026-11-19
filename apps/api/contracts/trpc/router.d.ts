export declare const appRouter: import("@trpc/server").TRPCBuiltRouter<{
    ctx: import("./context.ts").Context;
    meta: object;
    errorShape: {
        message: string;
        data: {
            stack: undefined;
            zodError: import("zod").typeToFlattenedError<any, string> | null;
            code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
            httpStatus: number;
            path?: string;
        };
        code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
    };
    transformer: false;
}, import("@trpc/server").TRPCDecorateCreateRouterOptions<{
    auth: import("@trpc/server").TRPCBuiltRouter<{
        ctx: import("./context.ts").Context;
        meta: object;
        errorShape: {
            message: string;
            data: {
                stack: undefined;
                zodError: import("zod").typeToFlattenedError<any, string> | null;
                code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                httpStatus: number;
                path?: string;
            };
            code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
        };
        transformer: false;
    }, import("@trpc/server").TRPCDecorateCreateRouterOptions<{
        register: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                username: string;
                fullName: string;
                email: string;
                phone: string;
                password: string;
            };
            output: {
                user: {
                    id: string;
                    username: string;
                    fullName: string;
                    role: "ADMIN" | "OPERATOR" | "VIEWER" | "CUSTOMER";
                };
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        login: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                username: string;
                password: string;
            };
            output: {
                user: {
                    id: string;
                    username: string;
                    fullName: string;
                    role: "ADMIN" | "OPERATOR" | "VIEWER" | "CUSTOMER";
                };
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        logout: import("@trpc/server").TRPCMutationProcedure<{
            input: void;
            output: {
                ok: boolean;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        me: import("@trpc/server").TRPCQueryProcedure<{
            input: void;
            output: {
                id: string;
                username: string;
                fullName: string;
                role: "ADMIN" | "OPERATOR" | "VIEWER" | "CUSTOMER";
                balanceVnd: number | null;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
    }>>;
    dashboard: import("@trpc/server").TRPCBuiltRouter<{
        ctx: import("./context.ts").Context;
        meta: object;
        errorShape: {
            message: string;
            data: {
                stack: undefined;
                zodError: import("zod").typeToFlattenedError<any, string> | null;
                code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                httpStatus: number;
                path?: string;
            };
            code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
        };
        transformer: false;
    }, import("@trpc/server").TRPCDecorateCreateRouterOptions<{
        summary: import("@trpc/server").TRPCQueryProcedure<{
            input: void;
            output: {
                spaces: {
                    total: number;
                    available: number;
                    occupied: number;
                };
                activeSessions: number;
                todaySessions: number;
                todayExits: number;
                todayRevenueVnd: number;
                gates: {
                    total: number;
                    active: number;
                };
                devices: {
                    total: number;
                    online: number;
                };
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
    }>>;
    parking: import("@trpc/server").TRPCBuiltRouter<{
        ctx: import("./context.ts").Context;
        meta: object;
        errorShape: {
            message: string;
            data: {
                stack: undefined;
                zodError: import("zod").typeToFlattenedError<any, string> | null;
                code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                httpStatus: number;
                path?: string;
            };
            code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
        };
        transformer: false;
    }, import("@trpc/server").TRPCDecorateCreateRouterOptions<{
        get: import("@trpc/server").TRPCQueryProcedure<{
            input: void;
            output: {
                totalSpaces: number;
                zones: {
                    id: string;
                    lotId: string;
                    name: string;
                    floor: number;
                    totalSpaces: number;
                    createdAt: Date;
                }[];
                spaces: {
                    id: string;
                    zoneId: string;
                    code: string;
                    status: "AVAILABLE" | "OCCUPIED" | "RESERVED" | "MAINTENANCE";
                    vehicleType: "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
                    updatedAt: Date;
                }[];
                occupancy: {
                    total: number;
                    available: number;
                    occupied: number;
                    reserved: number;
                    maintenance: number;
                };
                id: string;
                name: string;
                address: string | null;
                isActive: boolean;
                createdAt: Date;
                updatedAt: Date;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        save: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                name: string;
                isActive?: boolean | undefined;
                address?: string | undefined;
            };
            output: {
                id: string;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        addSpace: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                zoneId: string;
                code: string;
                vehicleType: "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
            };
            output: {
                id: string;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        removeSpace: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                id: string;
            };
            output: {
                ok: boolean;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        saveZone: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                name: string;
                floor: number;
                id?: string | undefined;
            };
            output: {
                id: string;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        removeZone: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                id: string;
            };
            output: {
                ok: boolean;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        pricingRules: import("@trpc/server").TRPCQueryProcedure<{
            input: void;
            output: never[] | {
                id: string;
                lotId: string;
                vehicleType: "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
                name: string;
                baseFeeVnd: number;
                baseMinutes: number;
                additionalFeeVnd: number;
                additionalMinutes: number;
                maxDailyFeeVnd: number | null;
                isActive: boolean;
                createdAt: Date;
                updatedAt: Date;
            }[];
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        savePricingRule: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                name: string;
                vehicleType: "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
                baseFeeVnd: number;
                baseMinutes: number;
                additionalFeeVnd: number;
                additionalMinutes: number;
                maxDailyFeeVnd: number | null;
                id?: string | undefined;
                isActive?: boolean | undefined;
            };
            output: {
                id: string;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        removePricingRule: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                id: string;
            };
            output: {
                ok: boolean;
                id: string;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
    }>>;
    vehicles: import("@trpc/server").TRPCBuiltRouter<{
        ctx: import("./context.ts").Context;
        meta: object;
        errorShape: {
            message: string;
            data: {
                stack: undefined;
                zodError: import("zod").typeToFlattenedError<any, string> | null;
                code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                httpStatus: number;
                path?: string;
            };
            code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
        };
        transformer: false;
    }, import("@trpc/server").TRPCDecorateCreateRouterOptions<{
        list: import("@trpc/server").TRPCQueryProcedure<{
            input: {
                search?: string | undefined;
                status?: "ACTIVE" | "INACTIVE" | "BLACKLISTED" | undefined;
                page?: number | undefined;
            };
            output: {
                items: {
                    id: string;
                    licensePlate: string;
                    normalizedPlate: string;
                    vehicleType: "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
                    ownerName: string | null;
                    ownerPhone: string | null;
                    ownerEmail: string | null;
                    ownerUserId: string | null;
                    ownerRemovedAt: Date | null;
                    notes: string | null;
                    status: "ACTIVE" | "INACTIVE" | "BLACKLISTED";
                    createdAt: Date;
                    updatedAt: Date;
                }[];
                total: number;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        get: import("@trpc/server").TRPCQueryProcedure<{
            input: {
                id: string;
            };
            output: {
                rfidTags: {
                    id: string;
                    vehicleId: string;
                    tagCode: string;
                    isActive: boolean;
                    createdAt: Date;
                }[];
                id: string;
                licensePlate: string;
                normalizedPlate: string;
                vehicleType: "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
                ownerName: string | null;
                ownerPhone: string | null;
                ownerEmail: string | null;
                ownerUserId: string | null;
                ownerRemovedAt: Date | null;
                notes: string | null;
                status: "ACTIVE" | "INACTIVE" | "BLACKLISTED";
                createdAt: Date;
                updatedAt: Date;
            } | null;
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        save: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                vehicleType: "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
                licensePlate: string;
                id?: string | undefined;
                ownerName?: string | undefined;
                ownerPhone?: string | undefined;
                ownerEmail?: string | undefined;
                notes?: string | undefined;
            };
            output: {
                id: string;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        associateTag: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                vehicleId: string;
                tagCode: string;
            };
            output: {
                ok: boolean;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        disable: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                id: string;
            };
            output: {
                ok: boolean;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
    }>>;
    sessions: import("@trpc/server").TRPCBuiltRouter<{
        ctx: import("./context.ts").Context;
        meta: object;
        errorShape: {
            message: string;
            data: {
                stack: undefined;
                zodError: import("zod").typeToFlattenedError<any, string> | null;
                code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                httpStatus: number;
                path?: string;
            };
            code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
        };
        transformer: false;
    }, import("@trpc/server").TRPCDecorateCreateRouterOptions<{
        list: import("@trpc/server").TRPCQueryProcedure<{
            input: {
                search?: string | undefined;
                status?: "PARKED" | "AWAITING_PAYMENT" | "PAID" | "EXITING" | "COMPLETED" | "DISPUTED" | "CANCELLED" | undefined;
                from?: string | undefined;
                to?: string | undefined;
                page?: number | undefined;
                visitorOnly?: boolean | undefined;
            };
            output: {
                items: {
                    paymentStatus: "PAID" | "UNPAID";
                    id: string;
                    lotId: string;
                    vehicleId: string | null;
                    licensePlate: string;
                    vehicleType: "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
                    entryGateId: string | null;
                    exitGateId: string | null;
                    spaceId: string | null;
                    entryDetectionId: string | null;
                    exitDetectionId: string | null;
                    entryTime: Date;
                    exitTime: Date | null;
                    status: "PARKED" | "AWAITING_PAYMENT" | "PAID" | "EXITING" | "COMPLETED" | "DISPUTED" | "CANCELLED";
                    pricingRuleId: string | null;
                    pricingSnapshot: unknown;
                    calculatedFeeVnd: number | null;
                    finalFeeVnd: number | null;
                    notes: string | null;
                    createdBy: string | null;
                    createdAt: Date;
                    updatedAt: Date;
                }[];
                total: number;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        get: import("@trpc/server").TRPCQueryProcedure<{
            input: {
                sessionId: string;
            };
            output: {
                payments: {
                    id: string;
                    sessionId: string;
                    idempotencyKey: string | null;
                    amountVnd: number;
                    method: "CASH" | "CARD" | "TRANSFER" | "SIMULATED" | "WALLET";
                    status: "PAID" | "PENDING" | "FAILED" | "REFUNDED";
                    providerRef: string | null;
                    processedBy: string | null;
                    processedAt: Date | null;
                    createdAt: Date;
                }[];
                auditLogs: {
                    id: string;
                    actorId: string | null;
                    actorUsername: string | null;
                    action: string;
                    resourceType: string;
                    resourceId: string | null;
                    reason: string | null;
                    before: unknown;
                    after: unknown;
                    ipAddress: string | null;
                    createdAt: Date;
                }[];
                entryEvidence: {
                    id: string;
                    verified: boolean | null;
                    verifiedBy: string | null;
                    verifiedAt: Date | null;
                    verificationReason: string | null;
                    externalEventId: string | null;
                    cameraId: string | null;
                    gateId: string | null;
                    plateNumber: string | null;
                    confidence: string | null;
                    boundingBox: unknown;
                    snapshotUrl: string | null;
                    capturedAt: Date;
                    createdAt: Date;
                } | null;
                exitEvidence: {
                    id: string;
                    verified: boolean | null;
                    verifiedBy: string | null;
                    verifiedAt: Date | null;
                    verificationReason: string | null;
                    externalEventId: string | null;
                    cameraId: string | null;
                    gateId: string | null;
                    plateNumber: string | null;
                    confidence: string | null;
                    boundingBox: unknown;
                    snapshotUrl: string | null;
                    capturedAt: Date;
                    createdAt: Date;
                } | null;
                id: string;
                lotId: string;
                vehicleId: string | null;
                licensePlate: string;
                vehicleType: "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
                entryGateId: string | null;
                exitGateId: string | null;
                spaceId: string | null;
                entryDetectionId: string | null;
                exitDetectionId: string | null;
                entryTime: Date;
                exitTime: Date | null;
                status: "PARKED" | "AWAITING_PAYMENT" | "PAID" | "EXITING" | "COMPLETED" | "DISPUTED" | "CANCELLED";
                pricingRuleId: string | null;
                pricingSnapshot: unknown;
                calculatedFeeVnd: number | null;
                finalFeeVnd: number | null;
                notes: string | null;
                createdBy: string | null;
                createdAt: Date;
                updatedAt: Date;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        create: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                vehicleType: "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
                licensePlate: string;
                entryGateId: string;
                spaceId?: string | undefined;
                entryDetectionId?: string | undefined;
            };
            output: {
                id: string;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        rfidProcess: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                gateId: string;
                direction: "ENTRY" | "EXIT";
                uid: string;
            };
            output: import("../modules/sessions/rfid-service.ts").HandleRfidScanResult;
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        quote: import("@trpc/server").TRPCQueryProcedure<{
            input: {
                sessionId: string;
            };
            output: {
                sessionId: string;
                durationMinutes: number;
                feeVnd: number;
                calculatedAt: string;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        exit: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                exitGateId: string;
                sessionId: string;
                exitDetectionId?: string | undefined;
                reason?: string | undefined;
            };
            output: {
                feeVnd: number;
                durationMinutes: number;
                walletCharged: boolean;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        pay: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                sessionId: string;
                method: "CASH" | "CARD" | "TRANSFER" | "SIMULATED";
                amountVnd?: number | undefined;
            };
            output: {
                paymentId: string;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        complete: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                sessionId: string;
            };
            output: {
                ok: boolean;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        parked: import("@trpc/server").TRPCQueryProcedure<{
            input: {
                search?: string | undefined;
                page?: number | undefined;
            };
            output: {
                items: {
                    spaceCode: string | null;
                    zoneName: string | null;
                    paymentStatus: "PAID" | "UNPAID";
                    id: string;
                    lotId: string;
                    vehicleId: string | null;
                    licensePlate: string;
                    vehicleType: "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
                    entryGateId: string | null;
                    exitGateId: string | null;
                    spaceId: string | null;
                    entryDetectionId: string | null;
                    exitDetectionId: string | null;
                    entryTime: Date;
                    exitTime: Date | null;
                    status: "PARKED" | "AWAITING_PAYMENT" | "PAID" | "EXITING" | "COMPLETED" | "DISPUTED" | "CANCELLED";
                    pricingRuleId: string | null;
                    pricingSnapshot: unknown;
                    calculatedFeeVnd: number | null;
                    finalFeeVnd: number | null;
                    notes: string | null;
                    createdBy: string | null;
                    createdAt: Date;
                    updatedAt: Date;
                }[];
                total: number;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        manualExit: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                exitGateId: string;
                sessionId: string;
                reason: string;
                paymentStatus: "PAID" | "UNPAID";
            };
            output: {
                feeVnd: number;
                paymentStatus: "PAID" | "UNPAID";
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
    }>>;
    gates: import("@trpc/server").TRPCBuiltRouter<{
        ctx: import("./context.ts").Context;
        meta: object;
        errorShape: {
            message: string;
            data: {
                stack: undefined;
                zodError: import("zod").typeToFlattenedError<any, string> | null;
                code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                httpStatus: number;
                path?: string;
            };
            code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
        };
        transformer: false;
    }, import("@trpc/server").TRPCDecorateCreateRouterOptions<{
        rfidStatus: import("@trpc/server").TRPCSubscriptionProcedure<{
            input: {
                gateId: string;
            };
            output: AsyncIterable<import("../modules/sessions/rfid-events.ts").RfidProcessStatus, void, any>;
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        preview: import("@trpc/server").TRPCSubscriptionProcedure<{
            input: void;
            output: AsyncIterable<{
                cameraId: string;
                plateNumber: string | null;
                confidence: number;
                boundingBox: {
                    width: number;
                    height: number;
                    x: number;
                    y: number;
                    coordinateSpace: "normalized";
                };
                capturedAt: string;
                schemaVersion: 1;
                eventId: string;
                snapshotUrl?: string | undefined;
                rawPayload?: Record<string, unknown> | undefined;
            }, void, any>;
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        list: import("@trpc/server").TRPCQueryProcedure<{
            input: {
                search?: string | undefined;
                page?: number | undefined;
            };
            output: {
                items: {
                    id: string;
                    lotId: string;
                    name: string;
                    type: "ENTRY" | "EXIT" | "BOTH";
                    status: "MAINTENANCE" | "OPEN" | "CLOSED";
                    isActive: boolean;
                    createdAt: Date;
                    updatedAt: Date;
                }[];
                total: number;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        detections: import("@trpc/server").TRPCQueryProcedure<{
            input: {
                gateId?: string | undefined;
                from?: string | undefined;
                to?: string | undefined;
                page?: number | undefined;
            };
            output: {
                items: {
                    id: string;
                    verified: boolean | null;
                    verifiedBy: string | null;
                    verifiedAt: Date | null;
                    verificationReason: string | null;
                    externalEventId: string | null;
                    cameraId: string | null;
                    gateId: string | null;
                    plateNumber: string | null;
                    confidence: string | null;
                    boundingBox: unknown;
                    snapshotUrl: string | null;
                    capturedAt: Date;
                    createdAt: Date;
                }[];
                total: number;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        save: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                name: string;
                isActive: boolean;
                status: "MAINTENANCE" | "OPEN" | "CLOSED";
                id?: string | undefined;
                type?: "ENTRY" | "EXIT" | "BOTH" | undefined;
            };
            output: {
                id: string;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        remove: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                id: string;
            };
            output: {
                ok: boolean;
                id: string;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        cameras: import("@trpc/server").TRPCQueryProcedure<{
            input: {
                gateId?: string | undefined;
            };
            output: {
                id: string;
                gateId: string | null;
                name: string;
                providerCameraId: string | null;
                isActive: boolean;
                createdAt: Date;
            }[];
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        stream: import("@trpc/server").TRPCQueryProcedure<{
            input: {
                cameraId: string;
            };
            output: {
                mode: "live";
                access: {
                    protocol: "websocket";
                    streamUrl: string;
                    expiresAt?: string | undefined;
                    metadata?: Record<string, unknown> | undefined;
                } | null;
                status: {
                    status: "unknown" | "online" | "offline" | "degraded";
                    message?: string | undefined;
                    lastHeartbeatAt?: string | undefined;
                };
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        ingest: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                cameraId: string;
                plateNumber: string | null;
                confidence: number;
                boundingBox: {
                    width: number;
                    height: number;
                    x: number;
                    y: number;
                    coordinateSpace?: "normalized" | undefined;
                };
                capturedAt: string;
                eventId: string;
                snapshotUrl?: string | undefined;
                schemaVersion?: 1 | undefined;
                rawPayload?: Record<string, unknown> | undefined;
            };
            output: {
                id: string;
                duplicate: boolean;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        verify: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                verified: boolean;
                reason: string;
                detectionId: string;
            };
            output: {
                ok: boolean;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
    }>>;
    devices: import("@trpc/server").TRPCBuiltRouter<{
        ctx: import("./context.ts").Context;
        meta: object;
        errorShape: {
            message: string;
            data: {
                stack: undefined;
                zodError: import("zod").typeToFlattenedError<any, string> | null;
                code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                httpStatus: number;
                path?: string;
            };
            code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
        };
        transformer: false;
    }, import("@trpc/server").TRPCDecorateCreateRouterOptions<{
        onUpdate: import("@trpc/server").TRPCSubscriptionProcedure<{
            input: void;
            output: AsyncIterable<import("../integrations/devices/gateway.ts").DeviceRealtimeUpdate, void, any>;
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        list: import("@trpc/server").TRPCQueryProcedure<{
            input: {
                search?: string | undefined;
                status?: "MAINTENANCE" | "ONLINE" | "OFFLINE" | "UNKNOWN" | undefined;
                page?: number | undefined;
            };
            output: {
                items: {
                    reportedSlots: {
                        id: string;
                        sensorId: string;
                        occupied?: boolean | undefined;
                    }[];
                    id: string;
                    gateId: string | null;
                    name: string;
                    type: "RFID_READER" | "BARRIER" | "SENSOR" | "DISPLAY" | "CAMERA_CONTROLLER" | "ESP32";
                    serialNumber: string | null;
                    firmwareVersion: string | null;
                    capabilities: string[];
                    status: "MAINTENANCE" | "ONLINE" | "OFFLINE" | "UNKNOWN";
                    lastSeenAt: Date | null;
                    metadata: unknown;
                    isActive: boolean;
                    createdAt: Date;
                    updatedAt: Date;
                }[];
                total: number;
                mode: string;
                live: {
                    mqtt: {
                        mode: "embedded-broker" | "external-broker" | "starting";
                        port: number;
                        lanIps: string[];
                        connectedCount: number;
                        clients: {
                            clientId: string;
                            remoteAddress: string;
                            connectedAt: string;
                            lastSeenAt: string;
                            subscriptions: string[];
                        }[];
                    };
                    online: boolean;
                    lastSeenAt: string | null;
                    ip: string | null;
                    rssi: number | null;
                    firmwareVersion: string;
                    barrierEntry: "OPEN" | "CLOSED";
                    barrierExit: "OPEN" | "CLOSED";
                    irEntryTrigger: boolean;
                    irEntrySafety: boolean;
                    irExitTrigger: boolean;
                    irExitSafety: boolean;
                    lastRfidUid: string | null;
                    lastRfidAt: string | null;
                    lastActionMessage: string | null;
                    entryScreenMessage: string;
                    exitScreenMessage: string;
                    lcd1Lines: [string, string, string, string];
                    lcd2Lines: [string, string, string, string];
                    slotSensors: import("../integrations/devices/hardware-controller.ts").SlotSensorState[];
                };
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        liveState: import("@trpc/server").TRPCQueryProcedure<{
            input: void;
            output: {
                counts: {
                    total: number;
                    available: number;
                    availableCar: number;
                    availableBike: number;
                };
                mqtt: {
                    mode: "embedded-broker" | "external-broker" | "starting";
                    port: number;
                    lanIps: string[];
                    connectedCount: number;
                    clients: {
                        clientId: string;
                        remoteAddress: string;
                        connectedAt: string;
                        lastSeenAt: string;
                        subscriptions: string[];
                    }[];
                };
                online: boolean;
                lastSeenAt: string | null;
                ip: string | null;
                rssi: number | null;
                firmwareVersion: string;
                barrierEntry: "OPEN" | "CLOSED";
                barrierExit: "OPEN" | "CLOSED";
                irEntryTrigger: boolean;
                irEntrySafety: boolean;
                irExitTrigger: boolean;
                irExitSafety: boolean;
                lastRfidUid: string | null;
                lastRfidAt: string | null;
                lastActionMessage: string | null;
                entryScreenMessage: string;
                exitScreenMessage: string;
                lcd1Lines: [string, string, string, string];
                lcd2Lines: [string, string, string, string];
                slotSensors: import("../integrations/devices/hardware-controller.ts").SlotSensorState[];
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        updateSlotSensor: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                slotIndex: number;
                occupied?: boolean | undefined;
                forceConfirm?: boolean | undefined;
                distanceCm?: number | undefined;
            };
            output: import("../integrations/devices/hardware-controller.ts").SlotSensorState | undefined;
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        history: import("@trpc/server").TRPCQueryProcedure<{
            input: {
                deviceId: string;
                page?: number | undefined;
            };
            output: {
                commands: {
                    id: string;
                    deviceId: string;
                    command: string;
                    payload: unknown;
                    status: "COMPLETED" | "PENDING" | "FAILED" | "SENT" | "ACKNOWLEDGED" | "TIMEOUT";
                    requestedBy: string | null;
                    sentAt: Date | null;
                    acknowledgedAt: Date | null;
                    completedAt: Date | null;
                    expiresAt: Date | null;
                    result: unknown;
                    createdAt: Date;
                }[];
                events: {
                    id: string;
                    deviceId: string;
                    eventType: string;
                    payload: unknown;
                    recordedAt: Date;
                }[];
                mode: string;
                live: {
                    mqtt: {
                        mode: "embedded-broker" | "external-broker" | "starting";
                        port: number;
                        lanIps: string[];
                        connectedCount: number;
                        clients: {
                            clientId: string;
                            remoteAddress: string;
                            connectedAt: string;
                            lastSeenAt: string;
                            subscriptions: string[];
                        }[];
                    };
                    online: boolean;
                    lastSeenAt: string | null;
                    ip: string | null;
                    rssi: number | null;
                    firmwareVersion: string;
                    barrierEntry: "OPEN" | "CLOSED";
                    barrierExit: "OPEN" | "CLOSED";
                    irEntryTrigger: boolean;
                    irEntrySafety: boolean;
                    irExitTrigger: boolean;
                    irExitSafety: boolean;
                    lastRfidUid: string | null;
                    lastRfidAt: string | null;
                    lastActionMessage: string | null;
                    entryScreenMessage: string;
                    exitScreenMessage: string;
                    lcd1Lines: [string, string, string, string];
                    lcd2Lines: [string, string, string, string];
                    slotSensors: import("../integrations/devices/hardware-controller.ts").SlotSensorState[];
                };
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        command: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                deviceId: string;
                command: "display.show_message" | "rfid.read" | "vehicle.presence" | "barrier.open" | "barrier.close" | "barrier.status" | "buzzer.beep";
                payload?: Record<string, unknown> | undefined;
            };
            output: {
                commandId: string;
                status: "COMPLETED" | "FAILED" | "TIMEOUT";
                message: string | undefined;
                mode: string;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
    }>>;
    analytics: import("@trpc/server").TRPCBuiltRouter<{
        ctx: import("./context.ts").Context;
        meta: object;
        errorShape: {
            message: string;
            data: {
                stack: undefined;
                zodError: import("zod").typeToFlattenedError<any, string> | null;
                code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                httpStatus: number;
                path?: string;
            };
            code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
        };
        transformer: false;
    }, import("@trpc/server").TRPCDecorateCreateRouterOptions<{
        report: import("@trpc/server").TRPCQueryProcedure<{
            input: {
                from: string;
                to: string;
            };
            output: {
                period: {
                    from: string;
                    to: string;
                };
                sessions: {
                    total: number;
                    completed: number;
                    visitors: number;
                    registered: number;
                };
                revenueVnd: number;
                daily: {
                    date: string;
                    sessions: number;
                    exits: number;
                    revenueVnd: number;
                    occupancy: number;
                }[];
                peakHours: {
                    hour: number;
                    count: number;
                }[];
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
    }>>;
    settings: import("@trpc/server").TRPCBuiltRouter<{
        ctx: import("./context.ts").Context;
        meta: object;
        errorShape: {
            message: string;
            data: {
                stack: undefined;
                zodError: import("zod").typeToFlattenedError<any, string> | null;
                code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                httpStatus: number;
                path?: string;
            };
            code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
        };
        transformer: false;
    }, import("@trpc/server").TRPCDecorateCreateRouterOptions<{
        get: import("@trpc/server").TRPCQueryProcedure<{
            input: {
                key: "preferences";
            };
            output: {
                key: string;
                value: unknown;
                updatedBy: string | null;
                updatedAt: Date;
            } | null;
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        save: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                key: "preferences";
                value: {
                    siteName: string;
                    contactPhone?: string | undefined;
                    entryBarrierAutoCloseSeconds?: number | undefined;
                    exitBarrierAutoCloseSeconds?: number | undefined;
                };
            };
            output: {
                ok: boolean;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
    }>>;
    admin: import("@trpc/server").TRPCBuiltRouter<{
        ctx: import("./context.ts").Context;
        meta: object;
        errorShape: {
            message: string;
            data: {
                stack: undefined;
                zodError: import("zod").typeToFlattenedError<any, string> | null;
                code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                httpStatus: number;
                path?: string;
            };
            code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
        };
        transformer: false;
    }, import("@trpc/server").TRPCDecorateCreateRouterOptions<{
        users: import("@trpc/server").TRPCQueryProcedure<{
            input: {
                search?: string | undefined;
                limit?: number | undefined;
                page?: number | undefined;
            };
            output: {
                items: {
                    id: string;
                    username: string;
                    fullName: string;
                    email: string | null;
                    role: "ADMIN" | "OPERATOR" | "VIEWER" | "CUSTOMER";
                    isActive: boolean;
                    createdAt: Date;
                }[];
                total: number;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        saveUser: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                role: "ADMIN" | "OPERATOR" | "VIEWER" | "CUSTOMER";
                username: string;
                fullName: string;
                id?: string | undefined;
                email?: string | undefined;
                isActive?: boolean | undefined;
                password?: string | undefined;
            };
            output: {
                id: string;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        audit: import("@trpc/server").TRPCQueryProcedure<{
            input: {
                search?: string | undefined;
                from?: string | undefined;
                to?: string | undefined;
                page?: number | undefined;
            };
            output: {
                items: {
                    id: string;
                    actorId: string | null;
                    actorUsername: string | null;
                    action: string;
                    resourceType: string;
                    resourceId: string | null;
                    reason: string | null;
                    before: unknown;
                    after: unknown;
                    ipAddress: string | null;
                    createdAt: Date;
                }[];
                total: number;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
    }>>;
    customer: import("@trpc/server").TRPCBuiltRouter<{
        ctx: import("./context.ts").Context;
        meta: object;
        errorShape: {
            message: string;
            data: {
                stack: undefined;
                zodError: import("zod").typeToFlattenedError<any, string> | null;
                code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                httpStatus: number;
                path?: string;
            };
            code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
        };
        transformer: false;
    }, import("@trpc/server").TRPCDecorateCreateRouterOptions<{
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
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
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
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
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
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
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
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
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
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
        removeVehicle: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                id: string;
            };
            output: {
                ok: boolean;
            };
            meta: object;
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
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
            errorShape: {
                message: string;
                data: {
                    stack: undefined;
                    zodError: import("zod").typeToFlattenedError<any, string> | null;
                    code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                    httpStatus: number;
                    path?: string;
                };
                code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
            };
        }>;
    }>>;
}>>;
export type AppRouter = typeof appRouter;
