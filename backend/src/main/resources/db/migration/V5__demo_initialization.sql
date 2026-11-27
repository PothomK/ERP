CREATE TABLE demo_initialization (
    id TINYINT NOT NULL PRIMARY KEY,
    seed_version VARCHAR(32) NOT NULL,
    completed_at DATETIME(6) NULL,
    CONSTRAINT ck_demo_singleton CHECK (id = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
