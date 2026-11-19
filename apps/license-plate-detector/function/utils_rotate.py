import math
import cv2
import numpy as np


def changeContrast(img):
    """Tăng tương phản cục bộ bằng CLAHE trên kênh L (không gian màu LAB)."""
    if img is None or img.size == 0:
        return img
    if len(img.shape) == 2:
        clahe = cv2.createCLAHE(clipLimit=3.0, tileGridSize=(8, 8))
        return clahe.apply(img)
    lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB)
    l_channel, a, b = cv2.split(lab)
    clahe = cv2.createCLAHE(clipLimit=3.0, tileGridSize=(8, 8))
    cl = clahe.apply(l_channel)
    limg = cv2.merge((cl, a, b))
    return cv2.cvtColor(limg, cv2.COLOR_LAB2BGR)


def unsharp_mask(img, amount: float = 1.25):
    """Làm nét nhẹ cho crop biển số từ camera độ phân giải thấp hoặc chuyển động."""
    if img is None or img.size == 0:
        return img
    blurred = cv2.GaussianBlur(img, (0, 0), sigmaX=1.5)
    sharpened = cv2.addWeighted(img, 1.0 + amount, blurred, -amount, 0)
    return sharpened


def rotate_image_with_matrix(image, angle: float, expand: bool = True):
    """Xoay ảnh theo góc (độ) và trả về (ảnh đã xoay, ma trận affine 2x3)."""
    if image is None or image.size == 0:
        return image, np.eye(2, 3, dtype=np.float64)
    h, w = image.shape[:2]
    cx, cy = w / 2.0, h / 2.0
    rot_mat = cv2.getRotationMatrix2D((cx, cy), angle, 1.0)
    if not expand:
        rotated = cv2.warpAffine(
            image,
            rot_mat,
            (w, h),
            flags=cv2.INTER_CUBIC,
            borderMode=cv2.BORDER_REPLICATE,
        )
        return rotated, rot_mat

    cos_a = abs(rot_mat[0, 0])
    sin_a = abs(rot_mat[0, 1])
    new_w = max(1, int(math.ceil(h * sin_a + w * cos_a)))
    new_h = max(1, int(math.ceil(h * cos_a + w * sin_a)))
    rot_mat[0, 2] += new_w / 2.0 - cx
    rot_mat[1, 2] += new_h / 2.0 - cy
    rotated = cv2.warpAffine(
        image,
        rot_mat,
        (new_w, new_h),
        flags=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_REPLICATE,
    )
    return rotated, rot_mat


def rotate_image(image, angle: float, expand: bool = True):
    """Xoay ảnh giữ nguyên toàn bộ nội dung (không cắt góc ký tự)."""
    rotated, _ = rotate_image_with_matrix(image, angle, expand=expand)
    return rotated


def unrotate_bbox(box, rot_mat, orig_w: int, orig_h: int):
    """Quy đổi bounding box (x1, y1, x2, y2) từ ảnh đã xoay ngược về tọa độ ảnh gốc."""
    x1, y1, x2, y2 = box
    inv = cv2.invertAffineTransform(rot_mat)
    corners = np.array(
        [[x1, y1, 1.0], [x2, y1, 1.0], [x2, y2, 1.0], [x1, y2, 1.0]], dtype=np.float64
    )
    orig_pts = corners @ inv.T
    ox1 = max(0, min(orig_w - 1, int(math.floor(np.min(orig_pts[:, 0])))))
    oy1 = max(0, min(orig_h - 1, int(math.floor(np.min(orig_pts[:, 1])))))
    ox2 = max(ox1 + 1, min(orig_w, int(math.ceil(np.max(orig_pts[:, 0])))))
    oy2 = max(oy1 + 1, min(orig_h, int(math.ceil(np.max(orig_pts[:, 1])))))
    return (ox1, oy1, ox2, oy2)


def _weighted_median(values: list[float], weights: list[float]) -> float:
    if not values:
        return 0.0
    pairs = sorted(zip(values, weights), key=lambda p: p[0])
    total = sum(w for _, w in pairs)
    if total <= 0:
        return float(np.median(values))
    acc = 0.0
    for val, w in pairs:
        acc += w
        if acc >= total / 2.0:
            return val
    return pairs[-1][0]


def compute_skew(src_img, center_thres=1) -> float:
    """
    Ước lượng góc nghiêng thực tế của biển số (tính bằng độ, phạm vi [-60, +60]).
    Kết hợp HoughLinesP có trọng số độ dài và minAreaRect của contour biển số.
    """
    if src_img is None or src_img.size == 0:
        return 0.0
    gray = cv2.cvtColor(src_img, cv2.COLOR_BGR2GRAY) if len(src_img.shape) == 3 else src_img
    h, w = gray.shape[:2]
    if h < 12 or w < 12:
        return 0.0

    blurred = cv2.bilateralFilter(gray, 5, 50, 50)
    edges = cv2.Canny(blurred, threshold1=40, threshold2=140, apertureSize=3, L2gradient=True)
    min_len = max(12.0, w * 0.35)
    lines = cv2.HoughLinesP(
        edges, 1, math.pi / 180.0, threshold=25, minLineLength=min_len, maxLineGap=max(6.0, h * 0.25)
    )

    angles: list[float] = []
    weights: list[float] = []
    if lines is not None:
        for line in lines:
            x1, y1, x2, y2 = line.reshape(-1)
            mid_y = (y1 + y2) / 2.0
            if center_thres == 1 and mid_y < 5:
                continue
            dx = float(x2 - x1)
            dy = float(y2 - y1)
            length = math.hypot(dx, dy)
            if length < 8.0:
                continue
            deg = math.degrees(math.atan2(dy, dx))
            if deg > 90.0:
                deg -= 180.0
            elif deg < -90.0:
                deg += 180.0
            # Chấp nhận cả góc nghiêng lớn tới +-60 độ
            if abs(deg) <= 60.0:
                angles.append(deg)
                weights.append(length)

    if angles:
        return float(_weighted_median(angles, weights))

    # Dự phòng bằng minAreaRect trên ngưỡng thích nghi
    thresh = cv2.adaptiveThreshold(
        blurred, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 15, 4
    )
    contours, _ = cv2.findContours(thresh, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    best_cnt = None
    best_area = 0.0
    for cnt in contours:
        area = cv2.contourArea(cnt)
        if area > best_area and area > (w * h * 0.15):
            best_area = area
            best_cnt = cnt
    if best_cnt is not None:
        (_, _), (rw, rh), rect_angle = cv2.minAreaRect(best_cnt)
        if rw > 0 and rh > 0:
            if rw < rh:
                rect_angle += 90.0
            if rect_angle > 90.0:
                rect_angle -= 180.0
            elif rect_angle < -90.0:
                rect_angle += 180.0
            if abs(rect_angle) <= 60.0:
                return float(rect_angle)

    return 0.0


def deskew(src_img, change_cons=1, center_thres=1):
    """Nắn thẳng ảnh biển số dựa trên góc nghiêng tính được."""
    if src_img is None or src_img.size == 0:
        return src_img
    work = changeContrast(src_img) if change_cons == 1 else src_img
    angle = compute_skew(work, center_thres)
    if abs(angle) < 1.2:
        return work
    return rotate_image(work, angle, expand=True)


def order_points(pts: np.ndarray) -> np.ndarray:
    """Sắp xếp 4 đỉnh tứ giác theo thứ tự: trên-trái, trên-phải, dưới-phải, dưới-trái."""
    rect = np.zeros((4, 2), dtype=np.float32)
    s = pts.sum(axis=1)
    rect[0] = pts[np.argmin(s)]
    rect[2] = pts[np.argmax(s)]
    diff = np.diff(pts, axis=1)
    rect[1] = pts[np.argmin(diff)]
    rect[3] = pts[np.argmax(diff)]
    return rect


def rectify_perspective(img):
    """
    Nắn phẳng biển số bị méo phối cảnh (hình thang / chụp xiên góc).
    Trả về ảnh đã nắn thẳng hoặc None nếu không tìm thấy tứ giác tin cậy.
    """
    if img is None or img.size == 0:
        return None
    h, w = img.shape[:2]
    if h < 16 or w < 24:
        return None

    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if len(img.shape) == 3 else img.copy()
    clahe = cv2.createCLAHE(clipLimit=2.5, tileGridSize=(8, 8)).apply(gray)
    filtered = cv2.bilateralFilter(clahe, 7, 55, 55)

    # Thử tìm viền biển số bằng Adaptive Threshold và Otsu
    candidates = [
        cv2.adaptiveThreshold(filtered, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 19, 3),
        cv2.threshold(filtered, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)[1],
    ]

    img_area = float(w * h)
    best_quad = None
    best_area = 0.0
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (3, 3))

    for binary in candidates:
        closed = cv2.morphologyEx(binary, cv2.MORPH_CLOSE, kernel, iterations=1)
        contours, _ = cv2.findContours(closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for cnt in contours:
            area = cv2.contourArea(cnt)
            if area < img_area * 0.22 or area > img_area * 0.98:
                continue
            peri = cv2.arcLength(cnt, True)
            approx = cv2.approxPolyDP(cnt, 0.03 * peri, True)
            if len(approx) == 4 and cv2.isContourConvex(approx):
                if area > best_area:
                    best_area = area
                    best_quad = approx.reshape(4, 2).astype(np.float32)

    if best_quad is None:
        return None

    rect = order_points(best_quad)
    tl, tr, br, bl = rect
    width_top = float(np.linalg.norm(tr - tl))
    width_bot = float(np.linalg.norm(br - bl))
    max_w = max(int(round(width_top)), int(round(width_bot)))

    height_left = float(np.linalg.norm(bl - tl))
    height_right = float(np.linalg.norm(br - tr))
    max_h = max(int(round(height_left)), int(round(height_right)))

    if max_w < 24 or max_h < 16:
        return None
    aspect = max_w / float(max_h)
    if aspect < 0.7 or aspect > 6.5:
        return None

    dst = np.array(
        [[0, 0], [max_w - 1, 0], [max_w - 1, max_h - 1], [0, max_h - 1]], dtype=np.float32
    )
    matrix = cv2.getPerspectiveTransform(rect, dst)
    warped = cv2.warpPerspective(
        img, matrix, (max_w, max_h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE
    )
    return warped


def shear_image(img, kx: float = 0.0, ky: float = 0.0):
    """Biến đổi trượt nghiêng (affine shear) để khắc phục góc nhìn chéo ngang/dọc."""
    if img is None or img.size == 0:
        return img
    h, w = img.shape[:2]
    shift_x = max(0.0, -kx * h)
    shift_y = max(0.0, -ky * w)
    new_w = max(1, int(math.ceil(w + abs(kx) * h)))
    new_h = max(1, int(math.ceil(h + abs(ky) * w)))
    mat = np.array([[1.0, kx, shift_x], [ky, 1.0, shift_y]], dtype=np.float64)
    return cv2.warpAffine(
        img, mat, (new_w, new_h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE
    )


def ensure_min_width(img, min_width: int = 240):
    """Phóng đại nhẹ nếu crop biển số nhỏ để OCR nhận diện ký tự chính xác hơn."""
    if img is None or img.size == 0:
        return img
    h, w = img.shape[:2]
    if w >= min_width or w <= 0:
        return img
    scale = min(3.5, min_width / float(w))
    return cv2.resize(
        img, (max(1, int(round(w * scale))), max(1, int(round(h * scale)))), interpolation=cv2.INTER_CUBIC
    )


def iter_plate_variants(crop, fast: bool = False):
    """
    Sinh lười (lazy generator) các biến thể nắn chỉnh (phối cảnh, xoay tự động, đa góc, trượt nghiêng)
    từ ảnh crop biển số để dừng sớm ngay khi OCR đọc thành công.
    """
    if crop is None or crop.size == 0:
        return

    base = ensure_min_width(crop, min_width=240)
    clahe = changeContrast(base)

    if fast:
        yield ("clahe", clahe)
        yield ("orig", base)
        yield ("deskew_clahe", deskew(base, 1, 1))
        yield ("sharp_clahe", unsharp_mask(clahe, 1.1))
        for angle in (-20, 20, -35, 35):
            yield (f"rot_{angle}", rotate_image(clahe, angle, expand=True))
        return

    rectified = rectify_perspective(base)
    if rectified is not None and rectified.size > 0:
        rectified = ensure_min_width(rectified, min_width=240)
        yield ("rectified_clahe", changeContrast(rectified))
        yield ("rectified", rectified)

    # Deskew tự động (kết hợp tăng tương phản và bản gốc)
    yield ("deskew_clahe", deskew(base, 1, 1))
    yield ("deskew_raw", deskew(base, 0, 0))

    # Bản gốc tăng tương phản & làm nét
    yield ("clahe", clahe)
    yield ("sharp_clahe", unsharp_mask(clahe, 1.1))
    yield ("orig", base)

    # Quét đa góc xoay cho các biển nghiêng nặng mà Hough không bắt được
    for angle in (-12, 12, -22, 22, -34, 34, -46, 46):
        yield (f"rot_{angle}", rotate_image(clahe, angle, expand=True))

    # Biến đổi trượt nghiêng cho biển bị chụp xiên góc từ bên hông
    for kx, ky in ((-0.22, 0.0), (0.22, 0.0), (0.0, -0.18), (0.0, 0.18)):
        yield (f"shear_{kx}_{ky}", shear_image(clahe, kx=kx, ky=ky))


def generate_plate_variants(crop, fast: bool = False) -> list[tuple[str, np.ndarray]]:
    """
    Sinh các biến thể nắn chỉnh (phối cảnh, xoay tự động, đa góc, trượt nghiêng)
    từ ảnh crop biển số để đọc được ở mọi góc nghiêng / méo.
    """
    return list(iter_plate_variants(crop, fast=fast))
