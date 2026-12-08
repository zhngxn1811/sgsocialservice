UPDATE "resource_posts"
SET "body" = replace("body", 'ComCare Hotline at 1800 777 0000', 'ComCare Hotline at 1800 222 0000'),
    "updated_at" = now()
WHERE "body" LIKE '%ComCare Hotline at 1800 777 0000%';
