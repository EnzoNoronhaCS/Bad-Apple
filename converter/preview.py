import argparse
import os
import struct

import cv2
import numpy as np

from convert import HEADER, ROOT, binarize, find_video


def read_bin(path):
    data = open(path, "rb").read()
    magic, version, fps, w, h, total, k = struct.unpack_from(HEADER, data)
    if magic != b"BAFX" or version != 1:
        raise SystemExit("arquivo não é BAFX v1")
    pos = struct.calcsize(HEADER)
    frames = []
    for _ in range(total):
        (n,) = struct.unpack_from("<H", data, pos)
        pos += 2
        contours = []
        for _ in range(n):
            hole = data[pos] & 1
            pos += 1
            pairs = np.frombuffer(data, "<f4", 2 * k, pos).reshape(k, 2)
            pos += 8 * k
            contours.append((hole, pairs[:, 0] + 1j * pairs[:, 1]))
        frames.append(contours)
    return w, h, k, frames


def reconstruct(contours, w, h, k, samples=400):
    m = (k - 1) // 2
    t = np.linspace(0, 2 * np.pi, samples, endpoint=False)
    basis = np.exp(1j * np.outer(np.arange(-m, m + 1), t))
    canvas = np.zeros((h, w), np.uint8)
    for _, c in contours:
        z = c @ basis
        pts = np.column_stack([z.real * h / 2 + w / 2, h / 2 - z.imag * h / 2])
        mask = np.zeros_like(canvas)
        cv2.fillPoly(mask, [np.round(pts).astype(np.int32)], 255)
        canvas ^= mask
    return canvas


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--video")
    p.add_argument("--otsu", action="store_true")
    p.add_argument("--frames", type=int, nargs="+", default=[0, 500, 1500, 3000])
    args = p.parse_args()

    w, h, k, frames = read_bin(os.path.join(ROOT, "data", "badapple.bin"))
    wanted = set(args.frames)
    outdir = os.path.join(ROOT, "data", "preview")
    os.makedirs(outdir, exist_ok=True)

    cap = cv2.VideoCapture(args.video or find_video())
    i = 0
    while wanted and i < len(frames):
        ok, frame = cap.read()
        if not ok:
            break
        if i in wanted:
            original = binarize(frame, w, args.otsu)
            fourier = reconstruct(frames[i], w, h, k)
            gap = np.full((h, 8), 128, np.uint8)
            out = os.path.join(outdir, f"frame_{i:05d}.png")
            cv2.imwrite(out, 255 - np.hstack([original, gap, fourier]))
            print(f"{out}  ({len(frames[i])} contornos)")
            wanted.discard(i)
        i += 1
    cap.release()


if __name__ == "__main__":
    main()
