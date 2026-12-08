WHITE = 250


def covers(raw, handle) -> bool:
    import ctypes
    fill, stroke = ctypes.c_int(), ctypes.c_int()
    if not raw.FPDFPath_GetDrawMode(handle, fill, stroke) or fill.value == 0:
        return False
    r, g, b, a = (ctypes.c_uint() for _ in range(4))
    if not raw.FPDFPageObj_GetFillColor(handle, r, g, b, a):
        return False
    return a.value == 255 and min(r.value, g.value, b.value) >= WHITE


def hidden(box, order: int, covers_: list) -> bool:
    x, y = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
    return any(at > order and c[0] <= x <= c[2] and c[1] <= y <= c[3] for at, c in covers_)
