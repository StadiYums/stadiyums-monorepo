CREATE TABLE express_stadiums (
  id text PRIMARY KEY, name text NOT NULL
);
--> statement-breakpoint
CREATE TABLE express_licenses (
  stadium_id text NOT NULL REFERENCES express_stadiums(id),
  module text NOT NULL CHECK (module IN ('stadium','vendor','payments')),
  starts_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  PRIMARY KEY (stadium_id,module)
);
--> statement-breakpoint
CREATE TABLE express_vendors (
  stadium_id text NOT NULL REFERENCES express_stadiums(id),
  id text NOT NULL,
  name text NOT NULL,
  PRIMARY KEY (stadium_id,id)
);
--> statement-breakpoint
CREATE TABLE express_events (
  stadium_id text NOT NULL REFERENCES express_stadiums(id),
  id text NOT NULL,
  name text NOT NULL,
  opens_at timestamptz NOT NULL,
  closes_at timestamptz NOT NULL CHECK (closes_at > opens_at),
  accepting boolean NOT NULL DEFAULT false,
  PRIMARY KEY (stadium_id,id)
);
--> statement-breakpoint
CREATE TABLE express_offers (
  id text PRIMARY KEY,
  stadium_id text NOT NULL,
  event_id text NOT NULL,
  vendor_id text NOT NULL,
  stand_name text NOT NULL,
  seats text[] NOT NULL,
  menu jsonb NOT NULL CHECK (jsonb_typeof(menu) = 'array'),
  max_active integer NOT NULL CHECK (max_active BETWEEN 1 AND 100),
  enabled boolean NOT NULL DEFAULT false,
  FOREIGN KEY (stadium_id,event_id) REFERENCES express_events(stadium_id,id),
  FOREIGN KEY (stadium_id,vendor_id) REFERENCES express_vendors(stadium_id,id)
);
--> statement-breakpoint
CREATE TABLE express_staff_keys (
  key_hash text PRIMARY KEY,
  stadium_id text NOT NULL REFERENCES express_stadiums(id),
  event_id text NOT NULL,
  role text NOT NULL CHECK (role IN ('stadium','vendor','runner')),
  offer_id text REFERENCES express_offers(id),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  FOREIGN KEY (stadium_id,event_id) REFERENCES express_events(stadium_id,id),
  CHECK ((role = 'stadium') = (offer_id IS NULL))
);
--> statement-breakpoint
CREATE TABLE express_orders (
  id uuid PRIMARY KEY,
  offer_id text NOT NULL REFERENCES express_offers(id),
  tracking_hash text NOT NULL,
  seat text NOT NULL,
  items jsonb NOT NULL,
  status text NOT NULL DEFAULT 'received' CHECK (status IN ('received','preparing','ready','out_for_delivery','delivered','cancelled')),
  runner_key_hash text REFERENCES express_staff_keys(key_hash),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz,
  version integer NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX express_orders_queue ON express_orders(offer_id,status,created_at);
--> statement-breakpoint
CREATE FUNCTION express_create_order(p_offer text, p_id uuid, p_hash text, p_seat text, p_items jsonb)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  o express_offers%ROWTYPE;
  e express_events%ROWTYPE;
  prior express_orders%ROWTYPE;
  packed jsonb;
BEGIN
  SELECT * INTO o FROM express_offers WHERE id = p_offer FOR UPDATE;
  IF NOT FOUND THEN RETURN 'unavailable'; END IF;
  SELECT * INTO e FROM express_events WHERE stadium_id = o.stadium_id AND id = o.event_id FOR UPDATE;
  SELECT * INTO prior FROM express_orders WHERE id = p_id;
  IF FOUND THEN
    IF prior.offer_id = p_offer AND prior.tracking_hash = p_hash AND prior.seat = p_seat
        AND prior.items->'request' = p_items THEN RETURN 'accepted'; END IF;
    RETURN 'conflict';
  END IF;
  IF NOT o.enabled OR NOT e.accepting OR now() < e.opens_at OR now() >= e.closes_at THEN RETURN 'unavailable'; END IF;
  IF (SELECT count(*) FROM express_licenses
      WHERE stadium_id = o.stadium_id AND module IN ('stadium','vendor')
        AND starts_at <= now() AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())) <> 2 THEN
    RETURN 'unavailable';
  END IF;
  IF NOT (p_seat = ANY(o.seats)) THEN RETURN 'seat'; END IF;
  IF jsonb_typeof(p_items) <> 'array' THEN RETURN 'menu'; END IF;
  IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 8 THEN RETURN 'menu'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) AS i
    WHERE coalesce(i->>'qty','') !~ '^[1-5]$' OR coalesce(length(i->>'id'),0) NOT BETWEEN 1 AND 64) THEN RETURN 'menu'; END IF;
  IF (SELECT count(DISTINCT i->>'id') FROM jsonb_array_elements(p_items) AS i) <> jsonb_array_length(p_items)
    OR (SELECT sum((i->>'qty')::int) FROM jsonb_array_elements(p_items) AS i) > 12 THEN RETURN 'menu'; END IF;
  IF (SELECT count(*) FROM express_orders WHERE offer_id = p_offer AND status NOT IN ('delivered','cancelled')) >= o.max_active THEN RETURN 'capacity'; END IF;
  IF (SELECT count(*) FROM express_orders WHERE offer_id = p_offer AND seat = p_seat AND status NOT IN ('delivered','cancelled')) >= 1 THEN RETURN 'seat_busy'; END IF;
  SELECT jsonb_agg(jsonb_build_object('id',m->>'id','name',m->>'name','qty',(i->>'qty')::int) ORDER BY i->>'id') INTO packed
  FROM jsonb_array_elements(p_items) AS i JOIN jsonb_array_elements(o.menu) AS m
  ON i->>'id' = m->>'id' AND m->'available' = 'true'::jsonb;
  IF packed IS NULL OR jsonb_array_length(packed) <> jsonb_array_length(p_items) THEN RETURN 'menu'; END IF;
  INSERT INTO express_orders(id,offer_id,tracking_hash,seat,items)
  VALUES(p_id,p_offer,p_hash,p_seat,jsonb_build_object('request',p_items,'lines',packed))
  ON CONFLICT (id) DO NOTHING;
  IF NOT FOUND THEN RETURN 'conflict'; END IF;
  RETURN 'accepted';
END
$$;
--> statement-breakpoint
CREATE TABLE express_order_events (
  order_id uuid NOT NULL REFERENCES express_orders(id),
  version integer NOT NULL,
  actor_key_hash text NOT NULL REFERENCES express_staff_keys(key_hash),
  from_status text NOT NULL,
  to_status text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (order_id,version)
);
