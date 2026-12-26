/**
 * Every business-rule failure is a CommerceError with a stable machine code.
 * MCP tools surface { code, message, ...details } so any agent can react to it
 * (e.g. ALLERGEN_CONFLICT → suggest an alternative; CART_CHANGED → preview again).
 */
export type CommerceErrorCode =
  | "NOT_FOUND"
  | "INVALID_INPUT"
  | "DIET_CONFLICT"
  | "ALLERGEN_CONFLICT"
  | "RESTAURANT_CLOSED"
  | "OUT_OF_AREA"
  | "CART_RESTAURANT_CONFLICT"
  | "CART_EMPTY"
  | "CONFIRMATION_REQUIRED"
  | "CONFIRMATION_INVALID"
  | "CONFIRMATION_EXPIRED"
  | "CONFIRMATION_USED"
  | "CART_CHANGED"
  | "HIGH_VALUE_ACK_REQUIRED"
  | "OVER_BUDGET_ACK_REQUIRED"
  | "CANNOT_CANCEL"
  | "GROUP_CLOSED"
  | "GROUP_CHANGED"
  | "GROUP_UNSAFE"
  | "NOT_ALLOWED";

export class CommerceError extends Error {
  constructor(
    public code: CommerceErrorCode,
    message: string,
    public details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "CommerceError";
  }
  toJSON() {
    return { code: this.code, message: this.message, ...this.details };
  }
}
