import { redirect } from 'next/navigation';
import { AIRDROPS_HREF } from '@/lib/airdrops.ts';

/** Airdrops are a tab of Earn: their former address keeps working. */
export default function AirdropsPage(): never {
  redirect(AIRDROPS_HREF);
}
