import { buildPhotoReviewDay } from "../domain/photoReviewPolicy.mjs";

/** Photo source for a household without Immich: every day is there, with no photos. */
export class WeeklyReviewNoPhotosAdapter {
  async searchOldest() {
    return null;
  }

  async getPhotosForDateRange(startDate, endDate) {
    const days = [];
    const cursor = new Date(`${startDate}T00:00:00.000Z`);
    const end = new Date(`${endDate}T00:00:00.000Z`);
    while (cursor <= end) {
      days.push(buildPhotoReviewDay({ date: cursor.toISOString().slice(0, 10), assets: [] }));
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return days;
  }
}
