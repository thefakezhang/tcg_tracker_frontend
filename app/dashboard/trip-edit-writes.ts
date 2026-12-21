// What saving the trip edit dialog writes (backend 000731).
//
// Closing a trip goes through close_trip alone, never a status write: it also
// freezes the trip's travel into the cost of its Japan cards and refuses while
// a Japan lot is a draft. Writing status = 'closed' first would leave a refused
// close looking done, with the travel unfrozen. So a save that closes the trip
// writes the other fields first (a new end date is then the one close_trip
// keeps) and leaves the status to close_trip.

export type TripEditFields = {
  name: string;
  started_at: string | null;
  ended_at: string | null;
  status: string;
};

export function tripEditWrites(currentStatus: string | undefined, edited: TripEditFields): {
  update: Partial<TripEditFields>;
  close: boolean;
} {
  const close = edited.status === "closed" && currentStatus !== "closed";
  const { status, ...rest } = edited;
  return { update: close ? rest : { ...rest, status }, close };
}
