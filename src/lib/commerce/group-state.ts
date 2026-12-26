export type GroupState = "open" | "time_up" | "placing" | "ordered" | "ended";

/** One row in the host's list of groups. */
export type GroupSummary = {
  id: string;
  name: string;
  restaurant: string;
  people: number;
  total: number;
  state: GroupState;
  /** Until friends can't add dishes any more. */
  seconds_left: number;
  /** Until the host can't order any more. */
  order_seconds_left: number;
  /** While there is an order that wasn't cancelled. */
  order_status: string | null;
  cancelled: boolean;
  created_at: string;
};

/** Not while an order is being placed or is on its way: friends follow it on the group's page. */
export const canDelete = (g: { state: GroupState; order_status: string | null }) => g.state !== "placing" && (g.state !== "ordered" || g.order_status === "DELIVERED");

/** The host can still order. */
export const isLive = (g: { state: GroupState }) => g.state === "open" || g.state === "time_up" || g.state === "placing";
