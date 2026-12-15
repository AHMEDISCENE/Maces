-- A saved layout can exist before pairing and survive disconnecting a reader.
ALTER TABLE home_widgets ADD COLUMN chart_frame text NOT NULL DEFAULT '1d'
  CHECK (chart_frame IN ('1h','4h','1d','1w','1m'));
