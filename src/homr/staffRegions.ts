// Ported from homr (https://github.com/liebharc/homr), homr/staff_regions.py, AGPL-3.0 with homr's exception.
import type { MultiStaff, Staff } from './model.ts';

const overlapsHorizontally = (staff: Staff, other: Staff) => !(other.minX > staff.maxX || staff.minX > other.maxX);

export class StaffRegions {
  staffs: Staff[];

  constructor(staffs: MultiStaff[]) {
    this.staffs = staffs.flatMap((ms) => ms.staffs);
  }

  getStartOfClosestStaffAbove(staff: Staff): number {
    const above = this.staffs.filter((o) => o.minY < staff.minY && overlapsHorizontally(staff, o)).map((o) => o.maxY);
    return above.length === 0 ? 0 : Math.max(...above);
  }

  getStartOfClosestStaffBelow(staff: Staff): number {
    const below = this.staffs.filter((o) => o.maxY > staff.maxY && overlapsHorizontally(staff, o)).map((o) => o.minY);
    // Larger than the height of any reasonable image.
    return below.length === 0 ? 1e12 : Math.min(...below);
  }
}
