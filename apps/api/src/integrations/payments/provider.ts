import { z } from "zod";

export const paymentRequestSchema = z.object({
    sessionId: z.string().uuid().optional(), // absent for wallet top-ups
    amountVnd: z.number().int().nonnegative(),
    idempotencyKey: z.string().min(1),
    description: z.string().optional(),
});

export const paymentResultSchema = z.object({
    providerRef: z.string(),
    status: z.enum(["SUCCESS", "PENDING", "FAILED"]),
    message: z.string().optional(),
});

export type PaymentRequest = z.infer<typeof paymentRequestSchema>;
export type PaymentResult = z.infer<typeof paymentResultSchema>;

export interface PaymentProvider {
    initiatePayment(request: PaymentRequest): Promise<PaymentResult>;
    verifyPayment(providerRef: string): Promise<PaymentResult>;
}

// ponytail: real payment gateway (VNPay/MoMo); implement when credentials are available
export class SimulatedPaymentProvider implements PaymentProvider {
    async initiatePayment(request: PaymentRequest): Promise<PaymentResult> {
        paymentRequestSchema.parse(request);
        return {
            providerRef: `SIM-${request.idempotencyKey}`,
            status: "SUCCESS",
            message: "Thanh toán mô phỏng thành công",
        };
    }

    async verifyPayment(providerRef: string): Promise<PaymentResult> {
        return { providerRef, status: "SUCCESS" };
    }
}

export const paymentProvider: PaymentProvider = new SimulatedPaymentProvider();
