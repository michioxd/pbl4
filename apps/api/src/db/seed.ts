/** Deterministic demo data; inserts only, so reruns never overwrite operational changes. */
import bcrypt from "bcryptjs";
import { sql } from "drizzle-orm";
import { db } from "./client.ts";

const ADMIN_ID = "00000000-0000-0000-0000-000000000001";
const OPERATOR_ID = "00000000-0000-0000-0000-000000000002";
const CUSTOMER_ID = "00000000-0000-0000-0000-000000000003";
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
const carSpace = (n: number) => `60000000-0000-0000-${String(n).padStart(4, "0")}-000000000001`;
const bikeSpace = (n: number) => `60000000-0000-0000-${String(n).padStart(4, "0")}-000000000002`;
const id = (prefix: string, n: number) => `${prefix}000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const at = (dayOffset: number, hour: number, minute = 0) => {
    const day = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Ho_Chi_Minh",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).format(new Date());
    const value = new Date(`${day}T00:00:00+07:00`);
    value.setTime(value.getTime() + ((dayOffset * 24 + hour) * 60 + minute) * 60_000);
    return value.toISOString();
};

const adminPassword = Bun.env.SEED_ADMIN_PASSWORD;
const operatorPassword = Bun.env.SEED_OPERATOR_PASSWORD;
const customerPassword = Bun.env.SEED_CUSTOMER_PASSWORD;
if (!adminPassword || !operatorPassword || adminPassword.length < 12 || operatorPassword.length < 12) {
    throw new Error("SEED_ADMIN_PASSWORD and SEED_OPERATOR_PASSWORD must contain at least 12 characters");
}
if (customerPassword !== undefined && customerPassword.length < 12) {
    throw new Error("SEED_CUSTOMER_PASSWORD must contain at least 12 characters");
}

const spaces = [
    ...Array.from(
        { length: 10 },
        (_, i) => `('${carSpace(i + 1)}','${ZONE_A_ID}','A${String(i + 1).padStart(2, "0")}','CAR','AVAILABLE')`,
    ),
    ...Array.from(
        { length: 10 },
        (_, i) => `('${bikeSpace(i + 1)}','${ZONE_B_ID}','B${String(i + 1).padStart(2, "0")}','MOTORBIKE','AVAILABLE')`,
    ),
];
const history = Array.from({ length: 21 }, (_, i) => {
    const day = -7 + Math.floor(i / 3);
    const slot = i % 3;
    const bike = slot === 1;
    const plate = `SEED-${String(i + 1).padStart(3, "0")}`;
    const fee = bike ? 4000 + (i % 3) * 1000 : 11000 + (i % 4) * 3000;
    return {
        n: i + 1,
        plate,
        bike,
        fee,
        entry: at(day, 7 + slot * 4, 10),
        exit: at(day, 9 + slot * 4, 25),
        space: bike ? bikeSpace(4 + slot) : carSpace(4 + slot),
    };
});

console.log("Seeding demo data...");
await db.transaction(async (tx) => {
    await tx.execute(sql`
    INSERT INTO users (id,username,password_hash,full_name,email,role) VALUES
      (${ADMIN_ID},'admin',${await bcrypt.hash(adminPassword, 12)},'Quản trị viên','admin@parking.local','ADMIN'),
      (${OPERATOR_ID},'operator',${await bcrypt.hash(operatorPassword, 12)},'Nhân viên vận hành','operator@parking.local','OPERATOR') ON CONFLICT DO NOTHING`);
    await tx.execute(
        sql`INSERT INTO parking_lots (id,name,address,total_spaces) VALUES (${LOT_ID},'Bãi đỗ xe Trung tâm','123 Nguyễn Huệ, Quận 1, TP.HCM',20) ON CONFLICT DO NOTHING`,
    );
    await tx.execute(
        sql`INSERT INTO parking_zones (id,lot_id,name,floor,total_spaces) VALUES (${ZONE_A_ID},${LOT_ID},'Tầng 1 - Khu A',1,10),(${ZONE_B_ID},${LOT_ID},'Tầng 1 - Khu B',1,10) ON CONFLICT DO NOTHING`,
    );
    await tx.execute(
        sql.raw(
            `INSERT INTO parking_spaces (id,zone_id,code,vehicle_type,status) VALUES ${spaces.join(",")} ON CONFLICT DO NOTHING`,
        ),
    );
    await tx.execute(sql`
    INSERT INTO pricing_rules (id,lot_id,vehicle_type,name,base_fee_vnd,base_minutes,additional_fee_vnd,additional_minutes,max_daily_fee_vnd) VALUES
      (${CAR_PRICE_ID},${LOT_ID},'CAR','Xe ô tô - Tiêu chuẩn',5000,60,3000,60,100000),
      (${BIKE_PRICE_ID},${LOT_ID},'MOTORBIKE','Xe máy - Tiêu chuẩn',2000,60,1000,60,30000) ON CONFLICT DO NOTHING`);
    await tx.execute(
        sql`INSERT INTO gates (id,lot_id,name,type,status,is_active) VALUES (${GATE_ENTRY_ID},${LOT_ID},'Cổng vào chính','ENTRY','OPEN',true),(${GATE_EXIT_ID},${LOT_ID},'Cổng ra chính','EXIT','OPEN',true) ON CONFLICT DO NOTHING`,
    );
    await tx.execute(sql`
      UPDATE cameras
      SET provider_camera_id = CASE provider_camera_id
        WHEN 'seed-camera-entry' THEN 'camera-entry'
        WHEN 'seed-camera-exit' THEN 'camera-exit'
        ELSE provider_camera_id
      END
      WHERE provider_camera_id IN ('seed-camera-entry', 'seed-camera-exit')
    `);
    await tx.execute(
        sql`INSERT INTO cameras (id,gate_id,name,provider_camera_id,is_active) VALUES
      (${CAMERA_ID},${GATE_ENTRY_ID},'Camera cổng vào','camera-entry',true),
      (${EXIT_CAMERA_ID},${GATE_EXIT_ID},'Camera cổng ra','camera-exit',true)
      ON CONFLICT (id) DO UPDATE SET
        gate_id = EXCLUDED.gate_id,
        name = EXCLUDED.name,
        provider_camera_id = EXCLUDED.provider_camera_id,
        is_active = EXCLUDED.is_active`,
    );
    await tx.execute(sql`INSERT INTO vehicles (id,license_plate,normalized_plate,vehicle_type,owner_name,owner_phone,status) VALUES
      ('70000000-0000-0000-0000-000000000001','51G-12345','51G12345','CAR','Nguyễn Văn An','0901234567','ACTIVE'),
      ('70000000-0000-0000-0000-000000000002','59P-67890','59P67890','MOTORBIKE','Trần Thị Bình','0912345678','ACTIVE'),
      ('70000000-0000-0000-0000-000000000003','30E-11111','30E11111','CAR','Lê Hoàng Cường','0923456789','ACTIVE') ON CONFLICT DO NOTHING`);
    if (customerPassword) {
        const created = await tx.execute(sql`
    INSERT INTO users (id,username,password_hash,full_name,email,phone,role,balance_vnd) VALUES
      (${CUSTOMER_ID},'customer',${await bcrypt.hash(customerPassword, 12)},'Khách hàng mẫu','customer@parking.local','0934567890','CUSTOMER',200000) ON CONFLICT DO NOTHING RETURNING id`);
        // Only with the insert that set the balance, so a rerun cannot desync the ledger.
        if (created.length)
            await tx.execute(sql`INSERT INTO wallet_transactions (user_id,type,amount_vnd,balance_after_vnd,provider_ref,idempotency_key) VALUES
      (${CUSTOMER_ID},'TOPUP',200000,200000,'SEED-TOPUP','seed-initial-topup')`);
        await tx.execute(sql`INSERT INTO vehicles (id,license_plate,normalized_plate,vehicle_type,owner_name,owner_phone,owner_email,owner_user_id,status) VALUES
      ('70000000-0000-0000-0000-000000000099','43A-99999','43A99999','CAR','Khách hàng mẫu','0934567890','customer@parking.local',${CUSTOMER_ID},'ACTIVE') ON CONFLICT DO NOTHING`);
    } else {
        console.warn("SEED_CUSTOMER_PASSWORD is not set; skipping the sample customer.");
    }
    await tx.execute(sql`INSERT INTO rfid_tags (id,vehicle_id,tag_code) VALUES
      ('a1000000-0000-0000-0000-000000000001','70000000-0000-0000-0000-000000000001','RFID-SEED-CAR-001'),
      ('a1000000-0000-0000-0000-000000000002','70000000-0000-0000-0000-000000000002','RFID-SEED-BIKE-001') ON CONFLICT DO NOTHING`);
    await tx.execute(sql`INSERT INTO devices (id,gate_id,name,type,serial_number,firmware_version,capabilities,status,last_seen_at,metadata,is_active) VALUES
      (${DEVICE_ID},${GATE_ENTRY_ID},'ESP32 Cổng vào','ESP32','ESP32-ENTRY-001','1.4.0','["rfid.read","barrier.open","barrier.close","barrier.status"]','ONLINE',${at(0, 12)}::timestamptz,'{"seeded":true}',true) ON CONFLICT DO NOTHING`);

    for (const h of history) {
        const detectionIn = id("b1", h.n * 2 - 1),
            detectionOut = id("b1", h.n * 2);
        const session = id("c1", h.n),
            payment = id("d1", h.n);
        const price = h.bike ? BIKE_PRICE_ID : CAR_PRICE_ID;
        const snapshot = h.bike
            ? {
                  name: "Xe máy - Tiêu chuẩn",
                  baseFeeVnd: 2000,
                  baseMinutes: 60,
                  additionalFeeVnd: 1000,
                  additionalMinutes: 60,
                  maxDailyFeeVnd: 30000,
              }
            : {
                  name: "Xe ô tô - Tiêu chuẩn",
                  baseFeeVnd: 5000,
                  baseMinutes: 60,
                  additionalFeeVnd: 3000,
                  additionalMinutes: 60,
                  maxDailyFeeVnd: 100000,
              };
        await tx.execute(sql`
      INSERT INTO plate_detections (id,external_event_id,camera_id,gate_id,plate_number,confidence,bounding_box,snapshot_url,captured_at,verified,verified_by,verified_at,verification_reason) VALUES
        (${detectionIn},${`seed-entry-${h.n}`},${CAMERA_ID},${GATE_ENTRY_ID},${h.plate},'0.97','{"x":0.18,"y":0.42,"width":0.31,"height":0.14}',${`/seed/plates/${h.plate}-entry.jpg`},${h.entry}::timestamptz,true,${OPERATOR_ID},${h.entry}::timestamptz,'Dữ liệu mẫu'),
        (${detectionOut},${`seed-exit-${h.n}`},${EXIT_CAMERA_ID},${GATE_EXIT_ID},${h.plate},'0.96','{"x":0.2,"y":0.41,"width":0.3,"height":0.15}',${`/seed/plates/${h.plate}-exit.jpg`},${h.exit}::timestamptz,true,${OPERATOR_ID},${h.exit}::timestamptz,'Dữ liệu mẫu') ON CONFLICT DO NOTHING`);
        await tx.execute(sql`INSERT INTO parking_sessions (id,lot_id,license_plate,vehicle_type,entry_gate_id,exit_gate_id,space_id,entry_detection_id,exit_detection_id,entry_time,exit_time,status,pricing_rule_id,pricing_snapshot,calculated_fee_vnd,final_fee_vnd,notes,created_by,created_at,updated_at) VALUES
        (${session},${LOT_ID},${h.plate},${h.bike ? "MOTORBIKE" : "CAR"},${GATE_ENTRY_ID},${GATE_EXIT_ID},${h.space},${detectionIn},${detectionOut},${h.entry}::timestamptz,${h.exit}::timestamptz,'COMPLETED',${price},${JSON.stringify(snapshot)}::jsonb,${h.fee},${h.fee},'Phiên lịch sử mẫu',${OPERATOR_ID},${h.entry}::timestamptz,${h.exit}::timestamptz) ON CONFLICT DO NOTHING`);
        await tx.execute(sql`INSERT INTO payments (id,session_id,idempotency_key,amount_vnd,method,status,provider_ref,processed_by,processed_at,created_at) VALUES
        (${payment},${session},${`seed-payment-${h.n}`},${h.fee},${h.n % 3 === 0 ? "TRANSFER" : h.n % 2 === 0 ? "CARD" : "CASH"},'PAID',${`SEED-${String(h.n).padStart(4, "0")}`},${OPERATOR_ID},${h.exit}::timestamptz,${h.exit}::timestamptz) ON CONFLICT DO NOTHING`);
    }

    const active = [
        {
            id: id("e1", 1),
            detection: id("b2", 1),
            plate: "51G-12345",
            vehicle: "70000000-0000-0000-0000-000000000001",
            type: "CAR",
            space: carSpace(1),
            price: CAR_PRICE_ID,
            time: at(0, 8, 15),
        },
        {
            id: id("e1", 2),
            detection: id("b2", 2),
            plate: "VISITOR-01",
            vehicle: null,
            type: "CAR",
            space: carSpace(2),
            price: CAR_PRICE_ID,
            time: at(0, 10, 40),
        },
        {
            id: id("e1", 3),
            detection: id("b2", 3),
            plate: "59P-67890",
            vehicle: "70000000-0000-0000-0000-000000000002",
            type: "MOTORBIKE",
            space: bikeSpace(1),
            price: BIKE_PRICE_ID,
            time: at(0, 9, 5),
        },
    ];
    for (const a of active) {
        const activeSnapshot = {
            baseFeeVnd: a.type === "CAR" ? 5000 : 2000,
            baseMinutes: 60,
            additionalFeeVnd: a.type === "CAR" ? 3000 : 1000,
            additionalMinutes: 60,
            maxDailyFeeVnd: a.type === "CAR" ? 100000 : 30000,
        };
        await tx.execute(sql`
    INSERT INTO plate_detections (id,external_event_id,camera_id,gate_id,plate_number,confidence,bounding_box,snapshot_url,captured_at,verified) VALUES
      (${a.detection},${`seed-active-${a.plate}`},${CAMERA_ID},${GATE_ENTRY_ID},${a.plate},'0.98','{"x":0.19,"y":0.4,"width":0.32,"height":0.15}',${`/seed/plates/${a.plate}-active.jpg`},${a.time}::timestamptz,true) ON CONFLICT DO NOTHING`);
        await tx.execute(sql`WITH inserted AS (
      INSERT INTO parking_sessions (id,lot_id,vehicle_id,license_plate,vehicle_type,entry_gate_id,space_id,entry_detection_id,entry_time,status,pricing_rule_id,pricing_snapshot,notes,created_by,created_at,updated_at)
            VALUES (${a.id},${LOT_ID},${a.vehicle},${a.plate.replace(/[.\s-]/g, "")},${a.type},${GATE_ENTRY_ID},${a.space},${a.detection},${a.time}::timestamptz,'PARKED',${a.price},${JSON.stringify(activeSnapshot)}::jsonb,'Phiên đang đỗ mẫu',${OPERATOR_ID},${a.time}::timestamptz,${a.time}::timestamptz)
      ON CONFLICT DO NOTHING RETURNING space_id
    ) UPDATE parking_spaces p SET status='OCCUPIED',updated_at=now() FROM inserted i WHERE p.id=i.space_id`);
        await tx.execute(
            sql`UPDATE parking_sessions SET pricing_snapshot=${JSON.stringify(activeSnapshot)}::jsonb,license_plate=${a.plate.replace(/[.\s-]/g, "")} WHERE id=${a.id} AND pricing_snapshot IS NULL`,
        );
    }

    for (let i = 1; i <= 14; i++)
        await tx.execute(sql`
    INSERT INTO device_events (id,device_id,event_type,payload,recorded_at) VALUES
      (${id("f1", i)},${DEVICE_ID},${i % 4 === 0 ? "RFID_READ" : "TELEMETRY"},${JSON.stringify(i % 4 === 0 ? { tagCode: `RFID-SEED-${i % 8 === 0 ? "BIKE" : "CAR"}-001`, accepted: true } : { temperatureC: 31 + (i % 3), signalDbm: -58 - i, barrier: i % 2 ? "closed" : "open" })}::jsonb,${at(-Math.floor((i - 1) / 2), 8 + (i % 2) * 6)}::timestamptz) ON CONFLICT DO NOTHING`);
});

console.log("Demo data seeded successfully.");
await db.$client.end();
