-- +goose Up
ALTER TABLE spaces
    ADD COLUMN default_send boolean NOT NULL DEFAULT true,
    ADD COLUMN default_voice boolean NOT NULL DEFAULT true;

ALTER TABLE space_roles
    ADD COLUMN color text NOT NULL DEFAULT '#78A9FF' CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
    ADD COLUMN position integer NOT NULL DEFAULT 0,
    ALTER COLUMN can_send DROP NOT NULL,
    ALTER COLUMN can_voice DROP NOT NULL;
WITH ranked AS (
    SELECT space_id, id, row_number() OVER (PARTITION BY space_id ORDER BY name,id) AS pos
    FROM space_roles
)
UPDATE space_roles r SET position=ranked.pos FROM ranked
WHERE r.space_id=ranked.space_id AND r.id=ranked.id;
CREATE INDEX space_role_order ON space_roles (space_id,position,id);

CREATE TABLE member_roles (
    space_id uuid NOT NULL,
    user_id uuid NOT NULL,
    role_id uuid NOT NULL,
    PRIMARY KEY (space_id,user_id,role_id),
    FOREIGN KEY (space_id,user_id) REFERENCES space_members(space_id,user_id) ON DELETE CASCADE,
    FOREIGN KEY (space_id,role_id) REFERENCES space_roles(space_id,id) ON DELETE CASCADE
);
CREATE INDEX member_roles_by_role ON member_roles(space_id,role_id);
INSERT INTO member_roles SELECT space_id,user_id,role_id FROM space_members WHERE role_id IS NOT NULL;
ALTER TABLE space_members DROP COLUMN role_id;

-- Each permission falls through independently to the next role, then @everyone.
CREATE VIEW member_access AS
SELECT m.space_id,m.user_id,m.role,
       coalesce(a.ids, ARRAY[]::text[]) AS role_ids,coalesce(a.color,'') AS color,
       m.role='owner' OR coalesce(a.can_send,s.default_send) AS can_send,
       m.role='owner' OR coalesce(a.can_voice,s.default_voice) AS can_voice
FROM space_members m JOIN spaces s ON s.id=m.space_id
CROSS JOIN LATERAL (
    SELECT array_agg(r.id::text ORDER BY r.position,r.id) AS ids,
           (array_agg(r.color ORDER BY r.position,r.id))[1] AS color,
           (array_agg(r.can_send ORDER BY r.position,r.id) FILTER (WHERE r.can_send IS NOT NULL))[1] AS can_send,
           (array_agg(r.can_voice ORDER BY r.position,r.id) FILTER (WHERE r.can_voice IS NOT NULL))[1] AS can_voice
    FROM member_roles mr JOIN space_roles r ON r.space_id=mr.space_id AND r.id=mr.role_id
    WHERE mr.space_id=m.space_id AND mr.user_id=m.user_id
) a;

-- +goose Down
-- Restrict downgrades to states representable by the single-role schema.
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM member_access WHERE cardinality(role_ids)>1)
       OR EXISTS (SELECT 1 FROM spaces WHERE NOT default_send OR NOT default_voice) THEN
        RAISE EXCEPTION 'Cannot downgrade with multiple roles or restricted defaults';
    END IF;
END $$;
-- +goose StatementEnd
DROP VIEW member_access;
ALTER TABLE space_members ADD COLUMN role_id uuid,
    ADD FOREIGN KEY (space_id,role_id) REFERENCES space_roles(space_id,id) ON DELETE SET NULL (role_id),
    ADD CHECK (role='member' OR role_id IS NULL);
UPDATE space_members m SET role_id=r.role_id FROM member_roles r
WHERE m.space_id=r.space_id AND m.user_id=r.user_id;
DROP TABLE member_roles;
UPDATE space_roles SET can_send=coalesce(can_send,true),can_voice=coalesce(can_voice,true);
ALTER TABLE space_roles DROP COLUMN color, DROP COLUMN position,
    ALTER COLUMN can_send SET NOT NULL, ALTER COLUMN can_voice SET NOT NULL;
ALTER TABLE spaces DROP COLUMN default_send,DROP COLUMN default_voice;
