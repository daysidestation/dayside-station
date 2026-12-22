/* One call over libfprint's own NBIS bozorth3 matcher, which the shipped
 * libfprint-2.so does not export. Built into libbz3score.so by the Dockerfile
 * from the libfprint release matching the installed package. */
#include <string.h>
#include <bozorth.h>

static void load(struct xyt_struct *s, int n, const int *x, const int *y, const int *t) {
  if (n > MAX_BOZORTH_MINUTIAE) n = MAX_BOZORTH_MINUTIAE;
  s->nrows = n;
  memcpy(s->xcol, x, n * sizeof(int));
  memcpy(s->ycol, y, n * sizeof(int));
  memcpy(s->thetacol, t, n * sizeof(int));
}

int bz3_score(int pn, const int *px, const int *py, const int *pt,
              int gn, const int *gx, const int *gy, const int *gt) {
  static struct xyt_struct probe, gallery;
  load(&probe, pn, px, py, pt);
  load(&gallery, gn, gx, gy, gt);
  return bozorth_to_gallery(bozorth_probe_init(&probe), &probe, &gallery);
}
