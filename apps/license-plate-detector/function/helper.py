import math
import re
import numpy as np

# Chuẩn biển số Việt Nam: 2 số mã tỉnh (10-99), 1-2 ký tự seri, dấu '-', 4-5 chữ số
VN_PLATE_RE = re.compile(r"^[1-9][0-9][A-Z][A-Z0-9]?[0-9]{4,5}$")

TO_DIGIT = {
    "O": "0",
    "D": "0",
    "Q": "0",
    "U": "0",
    "I": "1",
    "L": "1",
    "J": "1",
    "Z": "2",
    "E": "3",
    "A": "4",
    "S": "5",
    "G": "6",
    "T": "7",
    "B": "8",
}

TO_LETTER = {
    "0": "D",
    "1": "A",
    "2": "Z",
    "4": "A",
    "5": "S",
    "6": "G",
    "8": "B",
}


def linear_equation(x1, y1, x2, y2):
    if x2 == x1:
        return 0.0, float(y1)
    a = (y2 - y1) / (x2 - x1)
    b = y1 - a * x1
    return a, b


def check_point_linear(x, y, x1, y1, x2, y2):
    a, b = linear_equation(x1, y1, x2, y2)
    y_pred = a * x + b
    return math.isclose(y_pred, y, abs_tol=3)


def _char_nms(boxes, iou_thresh: float = 0.5):
    """Loại bỏ các box ký tự trùng lắp do OCR phát hiện đè lên nhau."""
    if len(boxes) <= 1:
        return boxes
    # Sắp xếp giảm dần theo confidence (cột index 4)
    sorted_boxes = sorted(boxes, key=lambda b: float(b[4]), reverse=True)
    kept = []
    for box in sorted_boxes:
        x1, y1, x2, y2 = float(box[0]), float(box[1]), float(box[2]), float(box[3])
        area = max(1e-6, (x2 - x1) * (y2 - y1))
        duplicate = False
        for k in kept:
            kx1, ky1, kx2, ky2 = float(k[0]), float(k[1]), float(k[2]), float(k[3])
            ix1 = max(x1, kx1)
            iy1 = max(y1, ky1)
            ix2 = min(x2, kx2)
            iy2 = min(y2, ky2)
            iw = max(0.0, ix2 - ix1)
            ih = max(0.0, iy2 - iy1)
            inter = iw * ih
            if inter <= 0:
                continue
            k_area = max(1e-6, (kx2 - kx1) * (ky2 - ky1))
            union = area + k_area - inter
            if inter / union > iou_thresh or inter / min(area, k_area) > 0.68:
                duplicate = True
                break
        if not duplicate:
            kept.append(box)
    return kept


def _clean_plate_raw(raw: str) -> str:
    return re.sub(r"[^A-Z0-9-]", "", raw.upper().strip())


def correct_vietnamese_plate(raw: str) -> str:
    """
    Sửa các lỗi nhầm ký tự OCR phổ biến dựa theo cấu trúc vị trí biển số Việt Nam.
    Nếu tách dòng có sẵn dấu '-' hợp lý, dùng vị trí dấu '-' để xác định seri 1 hay 2 ký tự.
    """
    cleaned = _clean_plate_raw(raw)
    if not cleaned:
        return "unknown"

    alnum = cleaned.replace("-", "")
    if len(alnum) < 7 or len(alnum) > 9:
        return cleaned

    dash_idx = cleaned.find("-")
    chars = list(alnum)

    # 2 ký tự đầu bắt buộc là chữ số mã tỉnh (10..99)
    for i in (0, 1):
        if chars[i] in TO_DIGIT:
            chars[i] = TO_DIGIT[chars[i]]

    # Ký tự thứ 3 bắt buộc là chữ cái (A..Z)
    if chars[2] in TO_LETTER:
        chars[2] = TO_LETTER[chars[2]]

    # Xác định ranh giới giữa phần đầu (prefix) và dãy số cuối (4 hoặc 5 chữ số)
    # 7 ký tự: 30A1234 -> prefix=3
    # 8 ký tự: 30A12345 (prefix=3) hoặc 59P11234 / 29AB1234 (prefix=4)
    # 9 ký tự: 59P112345 / 29AB12345 -> prefix=4
    if len(chars) == 7:
        prefix_len = 3
    elif len(chars) == 9:
        prefix_len = 4
    else:  # len == 8
        if dash_idx == 3:
            prefix_len = 3
        elif dash_idx == 4:
            prefix_len = 4
        elif chars[3].isdigit():
            # Nếu cả 5 ký tự cuối đều là số (hoặc dễ chuyển thành số), ưu tiên 30A-12345
            # trừ trường hợp 4 số cuối kết hợp chữ cái rõ ràng ở vị trí 3
            prefix_len = 3
        else:
            prefix_len = 4

    # Ép các ký tự ở phần số cuối về dạng chữ số
    for i in range(prefix_len, len(chars)):
        if chars[i] in TO_DIGIT:
            chars[i] = TO_DIGIT[chars[i]]

    candidate = "".join(chars)
    if VN_PLATE_RE.fullmatch(candidate):
        return f"{candidate[:prefix_len]}-{candidate[prefix_len:]}"

    # Thử phương án prefix_len còn lại với biển 8 ký tự (vd: 59P1-2345 bị đọc 59PI2345)
    if len(chars) == 8:
        alt_chars = list(alnum)
        for i in (0, 1):
            if alt_chars[i] in TO_DIGIT:
                alt_chars[i] = TO_DIGIT[alt_chars[i]]
        if alt_chars[2] in TO_LETTER:
            alt_chars[2] = TO_LETTER[alt_chars[2]]
        alt_prefix = 4 if prefix_len == 3 else 3
        for i in range(alt_prefix, 8):
            if alt_chars[i] in TO_DIGIT:
                alt_chars[i] = TO_DIGIT[alt_chars[i]]
        alt_cand = "".join(alt_chars)
        if VN_PLATE_RE.fullmatch(alt_cand):
            return f"{alt_cand[:alt_prefix]}-{alt_cand[alt_prefix:]}"

    return cleaned


def is_valid_vietnamese_plate(plate: str) -> bool:
    if not plate or plate == "unknown":
        return False
    return bool(VN_PLATE_RE.fullmatch(plate.replace("-", "").upper()))


def score_plate_candidate(plate: str, ocr_conf: float) -> float:
    """Chấm điểm mức độ tin cậy của một ứng viên biển số."""
    if not plate or plate == "unknown":
        return -1.0
    alnum = plate.replace("-", "")
    if not VN_PLATE_RE.fullmatch(alnum):
        return 0.0
    # Ưu tiên biển 8-9 ký tự (chuẩn 5 số mới / xe máy) hơn biển cụt 7 ký tự nếu độ tin cậy tương đương
    length_bonus = 0.15 if len(alnum) >= 8 else 0.05
    return ocr_conf + length_bonus


def _split_lines_rotation_invariant(centers):
    """
    Phân tách 1 dòng / 2 dòng và sắp xếp thứ tự ký tự bất biến với góc xoay [-65°, +65°].
    Mỗi phần tử trong centers là (x_c, y_c, h_box, label, conf).
    """
    pts_x = np.array([c[0] for c in centers], dtype=np.float64)
    pts_y = np.array([c[1] for c in centers], dtype=np.float64)
    median_h = float(np.median([c[2] for c in centers])) or 10.0

    best_score = float("inf")
    best_theta = 0.0
    best_is_two_line = False
    best_split_v = 0.0

    # Quét góc chiếu để tìm trục dòng chữ chuẩn xác dù ảnh bị nghiêng tới +-65 độ
    for deg in range(-64, 66, 2):
        rad = math.radians(deg)
        cos_t, sin_t = math.cos(rad), math.sin(rad)
        v = -pts_x * sin_t + pts_y * cos_t
        v_sorted = np.sort(v)

        # Kiểm tra 1 dòng: độ phân tán theo trục vuông góc rất nhỏ
        var_1 = float(np.var(v))
        span_v = float(v_sorted[-1] - v_sorted[0])

        # Kiểm tra tách 2 dòng tại khoảng trống lớn nhất trên trục v
        diffs = np.diff(v_sorted)
        max_gap_idx = int(np.argmax(diffs))
        max_gap = float(diffs[max_gap_idx])

        if max_gap > median_h * 0.42 and max_gap_idx >= 1 and (len(v_sorted) - max_gap_idx - 1) >= 2:
            g1 = v_sorted[: max_gap_idx + 1]
            g2 = v_sorted[max_gap_idx + 1 :]
            var_2 = (len(g1) * float(np.var(g1)) + len(g2) * float(np.var(g2))) / len(v_sorted)
            score = var_2 + 0.002 * abs(deg)
            is_two = True
            split_v = float((v_sorted[max_gap_idx] + v_sorted[max_gap_idx + 1]) / 2.0)
        else:
            score = var_1 + 0.002 * abs(deg)
            is_two = span_v > median_h * 0.90
            split_v = float(np.mean(v_sorted))

        if score < best_score:
            best_score = score
            best_theta = rad
            best_is_two_line = is_two
            best_split_v = split_v

    cos_t, sin_t = math.cos(best_theta), math.sin(best_theta)
    projected = []
    for x_c, y_c, _, label, conf in centers:
        u = x_c * cos_t + y_c * sin_t
        v = -x_c * sin_t + y_c * cos_t
        projected.append((u, v, label, conf))

    if best_is_two_line:
        line_1 = [p for p in projected if p[1] <= best_split_v]
        line_2 = [p for p in projected if p[1] > best_split_v]
        # Đảm bảo dòng 1 có ít nhất 2 ký tự, nếu không coi như 1 dòng
        if len(line_1) >= 2 and len(line_2) >= 2:
            line_1.sort(key=lambda p: p[0])
            line_2.sort(key=lambda p: p[0])
            raw = "".join(str(p[2]) for p in line_1) + "-" + "".join(str(p[2]) for p in line_2)
            return raw

    projected.sort(key=lambda p: p[0])
    return "".join(str(p[2]) for p in projected)


def read_plate_detailed(yolo_license_plate, im) -> tuple[str, float]:
    """
    Đọc ký tự biển số trên ảnh crop bằng mô hình OCR và trả về (biển số, độ tin cậy trung bình).
    Bất biến với góc nghiêng của biển số nhờ phân cụm dòng theo góc chiếu tối ưu.
    """
    if im is None or im.size == 0:
        return "unknown", 0.0
    results = yolo_license_plate(im)
    bb_list = results.pandas().xyxy[0].values.tolist()
    if len(bb_list) < 4 or len(bb_list) > 16:
        return "unknown", 0.0

    bb_list = _char_nms(bb_list, iou_thresh=0.50)
    if len(bb_list) < 4 or len(bb_list) > 14:
        return "unknown", 0.0

    centers = []
    confs = []
    for bb in bb_list:
        x_c = (float(bb[0]) + float(bb[2])) / 2.0
        y_c = (float(bb[1]) + float(bb[3])) / 2.0
        h_box = max(4.0, float(bb[3]) - float(bb[1]))
        conf = float(bb[4])
        label = str(bb[-1])
        centers.append((x_c, y_c, h_box, label, conf))
        confs.append(conf)

    raw_plate = _split_lines_rotation_invariant(centers)
    corrected = correct_vietnamese_plate(raw_plate)
    avg_conf = sum(confs) / len(confs) if confs else 0.0
    return corrected, avg_conf


def read_plate(yolo_license_plate, im) -> str:
    """Đọc ký tự và số trên ảnh biển số (tương thích ngược trả về chuỗi)."""
    plate, _ = read_plate_detailed(yolo_license_plate, im)
    return plate
