export function estimateHours(team: number, weeklyOffers: number, minutes: number) {
  const weekly = team * weeklyOffers * minutes / 60;
  return { weekly, monthly: weekly * 52 / 12, yearly: weekly * 52 };
}
