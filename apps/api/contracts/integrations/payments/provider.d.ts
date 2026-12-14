import { z } from "zod";
export declare const paymentRequestSchema: z.ZodObject<
    {
        sessionId: z.ZodOptional<z.ZodString>;
        amountVnd: z.ZodNumber;
        idempotencyKey: z.ZodString;
        description: z.ZodOptional<z.ZodString>;
    },
    "strip",
    z.ZodTypeAny,
    {
        idempotencyKey: string;
        amountVnd: number;
        sessionId?: string | undefined;
        description?: string | undefined;
    },
    {
        idempotencyKey: string;
        amountVnd: number;
        sessionId?: string | undefined;
        description?: string | undefined;
    }
>;
export declare const paymentResultSchema: z.ZodObject<
    {
        providerRef: z.ZodString;
        status: z.ZodEnum<["SUCCESS", "PENDING", "FAILED"]>;
        message: z.ZodOptional<z.ZodString>;
    },
    "strip",
    z.ZodTypeAny,
    {
        status: "PENDING" | "FAILED" | "SUCCESS";
        providerRef: string;
        message?: string | undefined;
    },
    {
        status: "PENDING" | "FAILED" | "SUCCESS";
        providerRef: string;
        message?: string | undefined;
    }
>;
export type PaymentRequest = z.infer<typeof paymentRequestSchema>;
export type PaymentResult = z.infer<typeof paymentResultSchema>;
export interface PaymentProvider {
    initiatePayment(request: PaymentRequest): Promise<PaymentResult>;
    verifyPayment(providerRef: string): Promise<PaymentResult>;
}
export declare class SimulatedPaymentProvider implements PaymentProvider {
    initiatePayment(request: PaymentRequest): Promise<PaymentResult>;
    verifyPayment(providerRef: string): Promise<PaymentResult>;
}
export declare const paymentProvider: PaymentProvider;
