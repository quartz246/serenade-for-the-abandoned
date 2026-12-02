import mraa, time
spi = mraa.Spi(0); spi.frequency(1000000); spi.mode(mraa.SPI_MODE0)
N = 150
def show(cols, br=3):
    b = bytearray(4)
    for (r, g, bl) in cols: b += bytearray([0xE0 | br, bl, g, r])
    b += bytearray(4 + len(cols) // 16 + 1)
    spi.write(b)
show([(0, 0, 0)] * N); time.sleep(3)                       # all off for 3 s
C = [(90, 0, 0), (90, 35, 0), (90, 80, 0), (0, 90, 0), (0, 80, 80), (0, 0, 90), (70, 0, 90)]
cols = []
for c in C: cols += [c] * 21
cols += [(0, 0, 0)] * (N - len(cols))
show(cols)
print("off 3s, then 7 blocks of 21: red orange yellow green cyan blue purple")
