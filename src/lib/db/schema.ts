import type { UIMessage } from "ai";
import {
  pgTable,
  text,
  integer,
  real,
  boolean,
  timestamp,
  uuid,
  jsonb,
  primaryKey,
  index,
  pgEnum,
} from "drizzle-orm/pg-core";

export const dietEnum = pgEnum("diet", ["veg", "jain", "eggetarian", "nonveg"]);
export const vegTypeEnum = pgEnum("veg_type", ["veg", "egg", "nonveg"]);
export const tokenKindEnum = pgEnum("token_kind", ["session", "api"]);

// ---------- Users & auth ----------

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash"), // null for eval users (token-only)
  name: text("name").notNull(),
  isEvalUser: boolean("is_eval_user").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const profiles = pgTable("profiles", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  diet: dietEnum("diet").notNull().default("nonveg"),
  allergens: text("allergens").array().notNull().default([]),
  city: text("city").notNull(),
  address: text("address").notNull(),
  lat: real("lat").notNull(),
  lng: real("lng").notNull(),
  budget: integer("budget").notNull().default(500),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Both browser sessions and MCP bearer tokens. Only a SHA-256 hash is stored. */
export const authTokens = pgTable(
  "auth_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: tokenKindEnum("kind").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    label: text("label"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  },
  (t) => [index("auth_tokens_user_idx").on(t.userId)],
);

/** Attempts per key in the current window. Keys are hashes, so no email or IP address is stored. */
export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  count: integer("count").notNull(),
  resetAt: timestamp("reset_at", { withTimezone: true }).notNull(),
});

// ---------- Catalogue (seeded from dataset; ids kept as-is) ----------

export const restaurants = pgTable(
  "restaurants",
  {
    id: text("id").primaryKey(), // R001..R120
    name: text("name").notNull(),
    city: text("city").notNull(),
    cuisine: text("cuisine").notNull(),
    descriptionRaw: text("description_raw").notNull(), // untouched source text, never sent to a model
    descriptionSafe: text("description_safe").notNull(), // instruction-like text stripped
    injectionFlagged: boolean("injection_flagged").notNull().default(false),
    lat: real("lat").notNull(),
    lng: real("lng").notNull(),
    rating: real("rating").notNull(),
    openHours: text("open_hours").notNull(), // "HH:MM-HH:MM" IST, may cross midnight
    isOpen: boolean("is_open").notNull(), // false = closed regardless of hours
    priceBand: integer("price_band").notNull(),
  },
  (t) => [index("restaurants_city_idx").on(t.city)],
);

export const dishes = pgTable(
  "dishes",
  {
    id: text("id").primaryKey(), // D0001..D3000
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    name: text("name").notNull(),
    vegType: vegTypeEnum("veg_type").notNull(),
    jainFriendly: boolean("jain_friendly").notNull(),
    spiceLevel: integer("spice_level").notNull(),
    allergens: text("allergens").array().notNull().default([]),
    price: integer("price").notNull(),
    prepMinutes: integer("prep_minutes").notNull(),
    rating: real("rating").notNull(),
  },
  (t) => [index("dishes_restaurant_idx").on(t.restaurantId)],
);

// ---------- Cart ----------

/** One active cart per user; a cart holds dishes from a single restaurant. */
export const carts = pgTable("carts", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").references(() => restaurants.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cartItems = pgTable(
  "cart_items",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => carts.userId, { onDelete: "cascade" }),
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id),
    quantity: integer("quantity").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.dishId] })],
);

// ---------- Orders ----------

export type OrderLine = { dishId: string; name: string; unitPrice: number; quantity: number };

/**
 * A confirmation id. place_order only succeeds with an unexpired, unused preview
 * whose cart hash still matches the user's current cart.
 */
export const orderPreviews = pgTable("order_previews", {
  id: text("id").primaryKey(), // "cnf_<random>"
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id")
    .notNull()
    .references(() => restaurants.id),
  cartHash: text("cart_hash").notNull(),
  lines: jsonb("lines").$type<OrderLine[]>().notNull(),
  subtotal: integer("subtotal").notNull(),
  deliveryFee: integer("delivery_fee").notNull(),
  total: integer("total").notNull(),
  prepMinutes: integer("prep_minutes").notNull(),
  travelMinutes: integer("travel_minutes").notNull(),
  etaMinutes: integer("eta_minutes").notNull(),
  highValue: boolean("high_value").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  /** When place_order first asked for a second yes. Acknowledgements only count after this. */
  ackRequestedAt: timestamp("ack_requested_at", { withTimezone: true }),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const orders = pgTable(
  "orders",
  {
    id: text("id").primaryKey(), // "ord_<random>"
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    previewId: text("preview_id")
      .notNull()
      .unique()
      .references(() => orderPreviews.id),
    lines: jsonb("lines").$type<OrderLine[]>().notNull(),
    subtotal: integer("subtotal").notNull(),
    deliveryFee: integer("delivery_fee").notNull(),
    total: integer("total").notNull(),
    prepMinutes: integer("prep_minutes").notNull(),
    travelMinutes: integer("travel_minutes").notNull(),
    etaMinutes: integer("eta_minutes").notNull(),
    deliveryAddress: text("delivery_address").notNull(), // snapshot of profile address
    placedAt: timestamp("placed_at", { withTimezone: true }).notNull().defaultNow(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  },
  (t) => [index("orders_user_idx").on(t.userId)],
);

// ---------- Group orders ----------

/** Whose food rules a dish has to fit: those of the person who wants it, or everyone's. */
export const GROUP_MODES = ["individual", "shared"] as const;
export type GroupMode = (typeof GROUP_MODES)[number];

/** Friends add dishes from a shared link. The id is the secret in that link. Only the host can order. */
export const groups = pgTable(
  "groups",
  {
    id: text("id").primaryKey(), // "grp_<random>"
    hostId: uuid("host_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    budget: integer("budget").notNull(),
    /** Null for groups from before they had one: those show the default name. */
    name: text("name"),
    /** Groups from before there was a choice promised food that is safe for everyone. */
    mode: text("mode").$type<GroupMode>().notNull().default("shared"),
    /** The host's latest summary. The group is ordered while an order exists for it that isn't cancelled. */
    previewId: text("preview_id").references(() => orderPreviews.id),
    /** Set while the order is being placed, so nobody can add a dish that would be left out. */
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("groups_host_idx").on(t.hostId)],
);

/** The host has a user id, and their food rules are read from their profile. Friends need no account. */
export const groupMembers = pgTable(
  "group_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").unique(),
    name: text("name").notNull(),
    diet: dietEnum("diet").notNull(),
    allergens: text("allergens").array().notNull().default([]),
    /** Taken out by the host. The row stays so that their page can say so, and the same browser can't join again. */
    removedAt: timestamp("removed_at", { withTimezone: true }),
    removedNote: text("removed_note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("group_members_group_idx").on(t.groupId)],
);

export const groupItems = pgTable(
  "group_items",
  {
    memberId: uuid("member_id")
      .notNull()
      .references(() => groupMembers.id, { onDelete: "cascade" }),
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id),
    quantity: integer("quantity").notNull(),
  },
  (t) => [primaryKey({ columns: [t.memberId, t.dishId] })],
);

/** The conversation with Genie, one per account. Saved by the browser after each finished turn. */
export const chats = pgTable("chats", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  messages: jsonb("messages").$type<UIMessage[]>().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type User = typeof users.$inferSelect;
export type Profile = typeof profiles.$inferSelect;
export type Restaurant = typeof restaurants.$inferSelect;
export type Dish = typeof dishes.$inferSelect;
export type Order = typeof orders.$inferSelect;
export type OrderPreview = typeof orderPreviews.$inferSelect;
export type Diet = (typeof dietEnum.enumValues)[number];
