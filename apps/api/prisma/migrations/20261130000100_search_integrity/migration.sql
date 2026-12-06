CREATE EXTENSION IF NOT EXISTS unaccent;

ALTER TABLE "Opportunity"
  ADD CHECK ("positions" > 0),
  ADD CHECK ("endAt" IS NULL OR ("startAt" IS NOT NULL AND "endAt" > "startAt")),
  ADD CHECK (
    ("payDisclosure" IN ('FIXED', 'RANGE') AND "payMin" IS NOT NULL AND "payMax" IS NOT NULL
      AND "payUnit" IS NOT NULL AND "payMin" > 0 AND "payMax" >= "payMin"
      AND ("payDisclosure" <> 'FIXED' OR "payMin" = "payMax"))
    OR ("payDisclosure" IN ('NEGOTIABLE', 'NOT_DISCLOSED') AND "payMin" IS NULL AND "payMax" IS NULL AND "payUnit" IS NULL)
  ),
  ADD CHECK ("applicationChannel" = 'INTERNAL' OR
    ("sourceUrl" IS NOT NULL AND "sourceName" IS NOT NULL AND "sourcePublishedAt" IS NOT NULL)),
  ADD COLUMN "searchVector" tsvector;

ALTER TABLE "Report" ADD CHECK (num_nonnulls("opportunityId", "providerId") = 1);
ALTER TABLE "ModerationAction" ADD CHECK (num_nonnulls("opportunityId", "providerId") = 1);
ALTER TABLE "Outcome" ADD CHECK (
  ("serviceRequestId" IS NOT NULL AND "opportunityId" IS NULL AND "applicationId" IS NULL)
  OR ("serviceRequestId" IS NULL AND "opportunityId" IS NOT NULL AND "applicationId" IS NOT NULL)
);
ALTER TABLE "ContractorProfile" ADD CHECK ("type" IN ('INDIVIDUAL', 'BUSINESS'));
ALTER TABLE "Media" ADD CHECK (
  ("purpose" = 'PORTFOLIO' AND "providerId" IS NOT NULL AND "reportId" IS NULL)
  OR ("purpose" = 'EVIDENCE' AND "providerId" IS NULL)
);

ALTER TABLE "ProviderProfile" ADD COLUMN "searchVector" tsvector;

CREATE FUNCTION nova_opportunity_search() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."searchVector" :=
    setweight(to_tsvector('portuguese', unaccent(NEW.title)), 'A') ||
    setweight(to_tsvector('portuguese', unaccent(coalesce(
      (SELECT name FROM "Category" WHERE id = NEW."categoryId"), ''))), 'B') ||
    setweight(to_tsvector('portuguese', unaccent(NEW.description)), 'C');
  RETURN NEW;
END;
$$;

CREATE FUNCTION nova_provider_search() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."searchVector" :=
    setweight(to_tsvector('portuguese', unaccent(NEW."displayName")), 'A') ||
    setweight(to_tsvector('portuguese', unaccent(coalesce((SELECT string_agg(c.name, ' ')
      FROM "ProviderCategory" pc JOIN "Category" c ON c.id = pc."categoryId" WHERE pc."providerId" = NEW.id), ''))), 'B') ||
    setweight(to_tsvector('portuguese', unaccent(NEW.bio)), 'C');
  RETURN NEW;
END;
$$;

CREATE TRIGGER "Opportunity_search" BEFORE INSERT OR UPDATE OF title, description, "categoryId"
ON "Opportunity" FOR EACH ROW EXECUTE FUNCTION nova_opportunity_search();
CREATE TRIGGER "Provider_search" BEFORE INSERT OR UPDATE OF "displayName", bio
ON "ProviderProfile" FOR EACH ROW EXECUTE FUNCTION nova_provider_search();

CREATE FUNCTION nova_refresh_provider_search() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    UPDATE "ProviderProfile" SET bio = bio WHERE id = OLD."providerId";
  END IF;
  IF TG_OP <> 'DELETE' THEN
    UPDATE "ProviderProfile" SET bio = bio WHERE id = NEW."providerId";
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER "ProviderCategory_search" AFTER INSERT OR UPDATE OR DELETE
ON "ProviderCategory" FOR EACH ROW EXECUTE FUNCTION nova_refresh_provider_search();

CREATE FUNCTION nova_refresh_category_search() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "Opportunity" SET title = title WHERE "categoryId" = NEW.id;
  UPDATE "ProviderProfile" p SET bio = p.bio FROM "ProviderCategory" pc
    WHERE p.id = pc."providerId" AND pc."categoryId" = NEW.id;
  RETURN NULL;
END;
$$;

CREATE TRIGGER "Category_search" AFTER UPDATE OF name ON "Category" FOR EACH ROW
WHEN (OLD.name IS DISTINCT FROM NEW.name) EXECUTE FUNCTION nova_refresh_category_search();

UPDATE "Opportunity" SET title = title;
UPDATE "ProviderProfile" SET bio = bio;
CREATE INDEX "Opportunity_search_gin" ON "Opportunity" USING gin("searchVector");
CREATE INDEX "Provider_search_gin" ON "ProviderProfile" USING gin("searchVector");
