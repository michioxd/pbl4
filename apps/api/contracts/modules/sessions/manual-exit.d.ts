export declare const manualSessionProcedures: {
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
    }>;
};
