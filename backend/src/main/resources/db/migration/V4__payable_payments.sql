CREATE TABLE payable_payment (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    payable_id BIGINT NOT NULL,
    request_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    amount DECIMAL(18,2) NOT NULL,
    registered_by BIGINT NOT NULL,
    registered_by_name VARCHAR(64) NOT NULL,
    registered_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    CONSTRAINT uk_payment_request UNIQUE (request_id),
    CONSTRAINT fk_payment_payable FOREIGN KEY (payable_id) REFERENCES payable(id),
    CONSTRAINT fk_payment_operator FOREIGN KEY (registered_by) REFERENCES app_user(id),
    CONSTRAINT ck_payment_amount CHECK (amount > 0),
    CONSTRAINT ck_payment_request CHECK (CHAR_LENGTH(request_id) BETWEEN 1 AND 64),
    INDEX idx_payment_payable_id (payable_id,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE INDEX idx_payable_status_id ON payable(status,id);
