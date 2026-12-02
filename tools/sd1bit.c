/* 1-bit second-order sigma-delta into UART frames (start 0, 8 data LSB-first, stop 1).
   sd1bit IN.f32 OUT.bin [order 1|2] [gain] : IN = float32 mono samples at the baud rate (one sample per bit), range -1..1
   The start/stop bits are forced; their error is fed back like any other bit. Order 1 is always stable. */
#include <stdio.h>
#include <stdlib.h>
int main(int c, char **v) {
  FILE *f = fopen(v[1], "rb"), *o = fopen(v[2], "wb"); if (!f || !o) return 1;
  int order = c > 3 ? atoi(v[3]) : 1; double gain = c > 4 ? atof(v[4]) : 0.7;
  float x[10]; double e1 = 0, e2 = 0, acc = 0; long frames = 0;
  while (fread(x, sizeof(float), 10, f) == 10) {
    unsigned char b = 0;
    for (int p = 0; p < 10; p++) {
      double q;
      if (order == 1) { acc += gain * x[p]; q = p == 0 ? -1 : p == 9 ? 1 : (acc >= 0 ? 1 : -1); acc -= q; }
      else { double u = gain * x[p] - (2 * e1 - e2); q = p == 0 ? -1 : p == 9 ? 1 : (u >= 0 ? 1 : -1); e2 = e1; e1 = q - u; }
      if (p >= 1 && p <= 8 && q > 0) b |= 1 << (p - 1);
    }
    fputc(b, o); frames++;
  }
  fclose(o); fprintf(stderr, "%ld bytes\n", frames); return 0;
}
