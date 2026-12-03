/* Ears: record a Galileo analog pin (A0 by default) to WAV files on the SD card, for analysis in the cloud.
   Build on the board:  gcc -O2 -std=gnu99 -o ears-rec ears-rec.c
   Run:                 ./ears-rec OUTDIR [seconds_per_file=60] [files=0 (forever)] [channel=0]
   Samples as fast as the ADC allows (~2,250/s measured on a Gen 1, Dec 2 2026) and writes each file's true
   measured rate into its WAV header. 16-bit mono; the 10-bit reading is centred and scaled x64.
   Files: OUTDIR/ears-<boot-seconds>-<n>.wav (the board clock is not set, so names use seconds since boot). */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <fcntl.h>
#include <unistd.h>
#include <stdint.h>
#include <time.h>
static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + t.tv_nsec / 1e9; }
static void hdr(FILE *f, uint32_t rate, uint32_t n) {
  uint32_t data = n * 2, riff = 36 + data, fmt = 16, br = rate * 2; uint16_t pcm = 1, ch = 1, ba = 2, bits = 16;
  fseek(f, 0, SEEK_SET);
  fwrite("RIFF", 1, 4, f); fwrite(&riff, 4, 1, f); fwrite("WAVEfmt ", 1, 8, f); fwrite(&fmt, 4, 1, f);
  fwrite(&pcm, 2, 1, f); fwrite(&ch, 2, 1, f); fwrite(&rate, 4, 1, f); fwrite(&br, 4, 1, f); fwrite(&ba, 2, 1, f); fwrite(&bits, 2, 1, f);
  fwrite("data", 1, 4, f); fwrite(&data, 4, 1, f);
}
int main(int argc, char **argv) {
  if (argc < 2) { fprintf(stderr, "usage: %s OUTDIR [sec_per_file] [files] [channel]\n", argv[0]); return 1; }
  const char *dir = argv[1]; double secs = argc > 2 ? atof(argv[2]) : 60; long files = argc > 3 ? atol(argv[3]) : 0; int chn = argc > 4 ? atoi(argv[4]) : 0;
  char path[256]; snprintf(path, sizeof path, "/sys/bus/iio/devices/iio:device0/in_voltage%d_raw", chn);
  int fd = open(path, O_RDONLY); if (fd < 0) { perror(path); return 1; }
  char b[16]; long boot = (long)now();
  for (long k = 0; files == 0 || k < files; k++) {
    char out[512]; snprintf(out, sizeof out, "%s/ears-%ld-%04ld.wav.part", dir, boot, k);
    FILE *f = fopen(out, "wb"); if (!f) { perror(out); return 1; }
    hdr(f, 2000, 0);
    uint32_t n = 0; double t0 = now(), t;
    do {
      int r = pread(fd, b, sizeof b - 1, 0); if (r <= 0) continue; b[r] = 0;
      int16_t s = (int16_t)((atoi(b) - 512) * 64); fwrite(&s, 2, 1, f); n++;
    } while ((t = now()) - t0 < secs);
    uint32_t rate = (uint32_t)(n / (t - t0) + 0.5);
    hdr(f, rate, n); fclose(f);
    char fin[512]; strcpy(fin, out); fin[strlen(fin) - 5] = 0; rename(out, fin);   /* .part -> .wav when complete */
    printf("%s %u samples %.1f s %u Hz\n", fin, n, t - t0, rate); fflush(stdout);
  }
  return 0;
}
