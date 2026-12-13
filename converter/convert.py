import argparse
import glob
import os
import struct
import subprocess
import sys

import cv2
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HEADER = "<4sBfHHIH"


def find_video():
    videos = glob.glob(os.path.join(ROOT, "media", "*.mp4"))
    if len(videos) != 1:
        sys.exit(f"esperava 1 vídeo em media/, achei {len(videos)}: use --video")
    return videos[0]


def binarize(frame, width, otsu):
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    h, w = gray.shape
    if w != width:
        gray = cv2.resize(gray, (width, round(h * width / w)), interpolation=cv2.INTER_AREA)
    flags = cv2.THRESH_BINARY_INV | (cv2.THRESH_OTSU if otsu else 0)
    return cv2.threshold(gray, 128, 255, flags)[1]


def resample(points, n):
    closed = np.vstack([points, points[:1]])
    seg = np.hypot(*np.diff(closed, axis=0).T)
    dist = np.concatenate([[0], np.cumsum(seg)])
    target = np.linspace(0, dist[-1], n, endpoint=False)
    return np.column_stack([np.interp(target, dist, closed[:, 0]), np.interp(target, dist, closed[:, 1])])


def frame_coefficients(mask, args):
    h, w = mask.shape
    contours, hierarchy = cv2.findContours(mask, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    result = []
    for i, contour in enumerate(contours):
        area = cv2.contourArea(contour)
        if area < args.min_area:
            continue
        pts = resample(contour[:, 0, :].astype(np.float64), args.points)
        z = (pts[:, 0] - w / 2) / (h / 2) - 1j * (pts[:, 1] - h / 2) / (h / 2)
        c = np.fft.fft(z) / args.points
        ks = np.arange(-args.harmonics, args.harmonics + 1) % args.points
        hole = hierarchy[0][i][3] != -1
        result.append((area, hole, c[ks]))
    result.sort(key=lambda r: -r[0])
    return result


def extract_audio(video):
    out = os.path.join(ROOT, "media", "audio.m4a")
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", video, "-vn", "-c:a", "aac", "-b:a", "192k", out], check=True)
    return out


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--video")
    p.add_argument("--width", type=int, default=480)
    p.add_argument("--otsu", action="store_true")
    p.add_argument("--min-area", type=float, default=30)
    p.add_argument("--points", type=int, default=512)
    p.add_argument("--harmonics", type=int, default=48)
    args = p.parse_args()
    if args.points < 2 * args.harmonics + 1:
        sys.exit("--points precisa ser pelo menos 2*harmonics+1")

    video = args.video or find_video()
    print("áudio:", extract_audio(video))

    cap = cv2.VideoCapture(video)
    if not cap.isOpened():
        sys.exit(f"não consegui abrir {video}")
    fps = cap.get(cv2.CAP_PROP_FPS)
    expected = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    k = 2 * args.harmonics + 1

    os.makedirs(os.path.join(ROOT, "data"), exist_ok=True)
    out = os.path.join(ROOT, "data", "badapple.bin")
    counts = []
    size = None
    with open(out, "wb") as f:
        f.write(b"\0" * struct.calcsize(HEADER))
        while True:
            ok, frame = cap.read()
            if not ok:
                break
            mask = binarize(frame, args.width, args.otsu)
            size = mask.shape
            contours = frame_coefficients(mask, args)
            f.write(struct.pack("<H", len(contours)))
            for _, hole, coefs in contours:
                f.write(struct.pack("<B", int(hole)))
                f.write(np.column_stack([coefs.real, coefs.imag]).astype("<f4").tobytes())
            counts.append(len(contours))
            print(f"\rquadro {len(counts)}/{expected}", end="", flush=True)
        if not counts:
            sys.exit("nenhum quadro lido")
        f.seek(0)
        f.write(struct.pack(HEADER, b"BAFX", 1, fps, size[1], size[0], len(counts), k))
    cap.release()

    print()
    print(f"quadros: {len(counts)}")
    print(f"contornos por quadro: média {np.mean(counts):.2f}, máximo {max(counts)}")
    print(f"arquivo: {out} ({os.path.getsize(out) / 1024 / 1024:.2f} MiB)")


if __name__ == "__main__":
    main()
