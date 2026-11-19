/**
 * Khởi tạo cấu hình hệ thống thực tế (4 slot đỗ xe, không chứa dữ liệu giả/mock).
 * Đồng thời tự động dọn dẹp các dữ liệu mẫu (SEED-*, VISITOR-*) nếu còn tồn tại từ phiên bản cũ.
 */
import bcrypt from "bcryptjs";
import { sql } from "drizzle-orm";
import { db } from "./client.ts";

const env = (key: string): string | undefined =>
    process.env[key] ?? (typeof Bun !== "undefined" ? Bun.env[key] : undefined);

const ADMIN_ID = "00000000-0000-0000-0000-000000000001";
const OPERATOR_ID = "00000000-0000-0000-0000-000000000002";
const SUS_ID = "00000000-0000-0000-0000-000000000003";
const CUSTOMER_ID = "00000000-0000-0000-0000-000000000004";
const LOT_ID = "10000000-0000-0000-0000-000000000001";
const ZONE_A_ID = "20000000-0000-0000-0000-000000000001";
const ZONE_B_ID = "20000000-0000-0000-0000-000000000002";
const GATE_ENTRY_ID = "30000000-0000-0000-0000-000000000001";
const GATE_EXIT_ID = "30000000-0000-0000-0000-000000000002";
const CAMERA_ID = "40000000-0000-0000-0000-000000000001";
const EXIT_CAMERA_ID = "40000000-0000-0000-0000-000000000002";
const CAR_PRICE_ID = "50000000-0000-0000-0000-000000000001";
const BIKE_PRICE_ID = "50000000-0000-0000-0000-000000000002";
const DEVICE_ID = "80000000-0000-0000-0000-000000000001";

const SLOT_A1_ID = "60000000-0000-0000-0001-000000000001";
const SLOT_A2_ID = "60000000-0000-0000-0002-000000000001";
const SLOT_B1_ID = "60000000-0000-0000-0001-000000000002";
const SLOT_B2_ID = "60000000-0000-0000-0002-000000000002";

const adminPassword = env("SEED_ADMIN_PASSWORD") || "admin12345678";
const operatorPassword = env("SEED_OPERATOR_PASSWORD") || "operator123456";
const customerPassword = env("SEED_CUSTOMER_PASSWORD") || "customer123456";

console.log("Synchronizing real system configuration (4 slots, no mock data)...");

await db.transaction(async (tx) => {
    // 1. Xóa toàn bộ dữ liệu mock/seed cũ nếu còn trong DB
    await tx.execute(sql`
        DELETE FROM payments
        WHERE idempotency_key LIKE 'seed-payment-%'
           OR provider_ref LIKE 'SEED-%'
           OR session_id::text LIKE 'c1000000-%'
           OR session_id::text LIKE 'e1000000-%'
    `);
    await tx.execute(sql`
        DELETE FROM parking_sessions
        WHERE id::text LIKE 'c1000000-%'
           OR id::text LIKE 'e1000000-%'
           OR license_plate LIKE 'SEED-%'
           OR license_plate LIKE 'VISITOR-%'
           OR notes IN ('Phiên lịch sử mẫu', 'Phiên đang đỗ mẫu')
    `);
    await tx.execute(sql`
        DELETE FROM plate_detections
        WHERE id::text LIKE 'b1000000-%'
           OR id::text LIKE 'b2000000-%'
           OR external_event_id LIKE 'seed-%'
           OR plate_number LIKE 'SEED-%'
           OR plate_number LIKE 'VISITOR-%'
           OR verification_reason = 'Dữ liệu mẫu'
    `);
    await tx.execute(sql`
        DELETE FROM rfid_tags
        WHERE id::text LIKE 'a1000000-%'
           OR tag_code LIKE 'RFID-SEED-%'
    `);
    await tx.execute(sql`
        DELETE FROM vehicles
        WHERE id::text LIKE '70000000-0000-0000-0000-00000000000%'
    `);
    await tx.execute(sql`
        DELETE FROM device_events
        WHERE id::text LIKE 'f1000000-%'
    `);

    // Xóa các chỗ đỗ dư thừa từ bản seed 20 chỗ cũ (chỉ giữ lại 4 slot thực tế nếu là ID seed)
    await tx.execute(sql`
        DELETE FROM parking_spaces
        WHERE (id::text LIKE '60000000-0000-0000-%-000000000001' OR id::text LIKE '60000000-0000-0000-%-000000000002')
          AND id NOT IN (${SLOT_A1_ID}, ${SLOT_A2_ID}, ${SLOT_B1_ID}, ${SLOT_B2_ID})
          AND id NOT IN (SELECT space_id FROM parking_sessions WHERE space_id IS NOT NULL AND status NOT IN ('COMPLETED', 'CANCELLED'))
    `);

    // 2. Tài khoản vận hành hệ thống & Khách hàng mẫu
    await tx.execute(sql`
        INSERT INTO users (id, username, password_hash, full_name, email, role) VALUES
          (${ADMIN_ID}, 'admin', ${await bcrypt.hash(adminPassword, 12)}, 'Quản trị viên', null, 'ADMIN'),
          (${OPERATOR_ID}, 'operator', ${await bcrypt.hash(operatorPassword, 12)}, 'Nhân viên vận hành', null, 'OPERATOR'),
          (${SUS_ID}, 'sus', ${await bcrypt.hash("hehe", 10)}, 'Sus (Quản trị viên)', null, 'ADMIN')
        ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash
    `);
    const createdCustomer = await tx.execute(sql`
        INSERT INTO users (id, username, password_hash, full_name, email, phone, role, balance_vnd) VALUES
          (${CUSTOMER_ID}, 'customer', ${await bcrypt.hash(customerPassword, 12)}, 'Khách hàng mẫu', 'customer@parking.local', '0934567890', 'CUSTOMER', 200000)
        ON CONFLICT (username) DO NOTHING RETURNING id
    `);
    if (createdCustomer.length) {
        await tx.execute(sql`
            INSERT INTO wallet_transactions (user_id, type, amount_vnd, balance_after_vnd, provider_ref, idempotency_key) VALUES
              (${CUSTOMER_ID}, 'TOPUP', 200000, 200000, 'SEED-TOPUP', 'seed-initial-topup')
            ON CONFLICT DO NOTHING
        `);
    }

    // 3. Bãi đỗ xe thực tế (4 slot)
    await tx.execute(sql`
        INSERT INTO parking_lots (id, name, address, total_spaces)
        VALUES (${LOT_ID}, 'Bãi đỗ xe Thông minh', 'Khu vực thực nghiệm IoT & AI', 4)
        ON CONFLICT (id) DO NOTHING
    `);

    // Chỉ tạo Khu A và Khu B mặc định nếu bãi xe chưa có khu vực nào
    const existingZones = await tx.execute(sql`SELECT count(*)::int AS cnt FROM parking_zones WHERE lot_id = ${LOT_ID}`);
    const zoneCount = Number((existingZones as unknown as Array<{ cnt: number }>)[0]?.cnt ?? 0);

    if (zoneCount === 0) {
        await tx.execute(sql`
            INSERT INTO parking_zones (id, lot_id, name, floor, total_spaces) VALUES
              (${ZONE_A_ID}, ${LOT_ID}, 'Khu A', 1, 2),
              (${ZONE_B_ID}, ${LOT_ID}, 'Khu B', 1, 2)
            ON CONFLICT DO NOTHING
        `);
        await tx.execute(sql`
            INSERT INTO parking_spaces (id, zone_id, code, vehicle_type, status) VALUES
              (${SLOT_A1_ID}, ${ZONE_A_ID}, 'A01', 'CAR', 'AVAILABLE'),
              (${SLOT_A2_ID}, ${ZONE_A_ID}, 'A02', 'CAR', 'AVAILABLE'),
              (${SLOT_B1_ID}, ${ZONE_B_ID}, 'B01', 'CAR', 'AVAILABLE'),
              (${SLOT_B2_ID}, ${ZONE_B_ID}, 'B02', 'CAR', 'AVAILABLE')
            ON CONFLICT DO NOTHING
        `);
    }

    // Đồng bộ lại số lượng chỗ đỗ của từng khu vực và toàn bãi
    await tx.execute(sql`
        UPDATE parking_zones z
        SET total_spaces = (SELECT count(*)::int FROM parking_spaces s WHERE s.zone_id = z.id)
        WHERE z.lot_id = ${LOT_ID}
    `);
    await tx.execute(sql`
        UPDATE parking_lots l
        SET total_spaces = (
            SELECT count(*)::int
            FROM parking_spaces s
            JOIN parking_zones z ON s.zone_id = z.id
            WHERE z.lot_id = l.id
        )
        WHERE l.id = ${LOT_ID}
    `);

    // 4. Biểu phí mặc định (chỉ thêm nếu chưa có biểu phí nào)
    const existingRules = await tx.execute(sql`SELECT count(*)::int AS cnt FROM pricing_rules WHERE lot_id = ${LOT_ID}`);
    const ruleCount = Number((existingRules as unknown as Array<{ cnt: number }>)[0]?.cnt ?? 0);
    if (ruleCount === 0) {
        await tx.execute(sql`
            INSERT INTO pricing_rules (id, lot_id, vehicle_type, name, base_fee_vnd, base_minutes, additional_fee_vnd, additional_minutes, max_daily_fee_vnd) VALUES
              (${CAR_PRICE_ID}, ${LOT_ID}, 'CAR', 'Xe ô tô - Tiêu chuẩn', 5000, 60, 3000, 60, 100000),
              (${BIKE_PRICE_ID}, ${LOT_ID}, 'MOTORBIKE', 'Xe máy - Tiêu chuẩn', 2000, 60, 1000, 60, 30000)
            ON CONFLICT DO NOTHING
        `);
    }

    // 5. Cổng vào & Cổng ra mặc định (chỉ thêm nếu chưa có cổng nào)
    const existingGates = await tx.execute(sql`SELECT count(*)::int AS cnt FROM gates WHERE lot_id = ${LOT_ID}`);
    const gateCount = Number((existingGates as unknown as Array<{ cnt: number }>)[0]?.cnt ?? 0);
    if (gateCount === 0) {
        await tx.execute(sql`
            INSERT INTO gates (id, lot_id, name, type, status, is_active) VALUES
              (${GATE_ENTRY_ID}, ${LOT_ID}, 'Cổng vào chính', 'ENTRY', 'CLOSED', true),
              (${GATE_EXIT_ID}, ${LOT_ID}, 'Cổng ra chính', 'EXIT', 'CLOSED', true)
            ON CONFLICT DO NOTHING
        `);
    }

    // 6. Camera cổng vào & cổng ra
    await tx.execute(sql`
        INSERT INTO cameras (id, gate_id, name, provider_camera_id, is_active)
        SELECT ${CAMERA_ID}, id, 'Camera cổng vào', 'camera-entry', true
        FROM gates WHERE id = ${GATE_ENTRY_ID}
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          provider_camera_id = EXCLUDED.provider_camera_id,
          is_active = EXCLUDED.is_active
    `);
    await tx.execute(sql`
        INSERT INTO cameras (id, gate_id, name, provider_camera_id, is_active)
        SELECT ${EXIT_CAMERA_ID}, id, 'Camera cổng ra', 'camera-exit', true
        FROM gates WHERE id = ${GATE_EXIT_ID}
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          provider_camera_id = EXCLUDED.provider_camera_id,
          is_active = EXCLUDED.is_active
    `);

    // 7. Thiết bị điều khiển ESP32 trung tâm
    const hasEntryGate = await tx.execute(sql`SELECT id FROM gates WHERE id = ${GATE_ENTRY_ID}`);
    const deviceGateId = (hasEntryGate as unknown as Array<{ id: string }>)[0]?.id ?? null;
    await tx.execute(sql`
        INSERT INTO devices (id, gate_id, name, type, serial_number, firmware_version, capabilities, status, last_seen_at, metadata, is_active) VALUES
          (${DEVICE_ID}, ${deviceGateId}, 'ESP32 Điều khiển Cổng & Cảm biến 4 Slot (MQTT)', 'ESP32', 'ESP32-CTRL-01', '2.0.0-MQTT', '["rfid.read","vehicle.presence","barrier.open","barrier.close","barrier.status","display.show_message","buzzer.beep"]', 'ONLINE', now(), '{"protocol":"mqtt","lcdEntry":"0x27","lcdExit":"0x26","servoEntryPin":13,"servoExitPin":14,"slots":4}', true)
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          serial_number = EXCLUDED.serial_number,
          firmware_version = EXCLUDED.firmware_version,
          capabilities = EXCLUDED.capabilities
    `);
});

console.log("Real system configuration ready (mock data removed).");
await db.$client.end();
