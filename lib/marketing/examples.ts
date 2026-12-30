export function estimateHours(team: number, weeklyOffers: number, minutes: number) {
  const weekly = team * weeklyOffers * Math.max(0, minutes) / 60;
  return { weekly, monthly: weekly * 45 / 12, yearly: weekly * 45 };
}
