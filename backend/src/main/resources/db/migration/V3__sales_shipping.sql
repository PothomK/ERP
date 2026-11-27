CREATE TABLE sales_order (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    order_no VARCHAR(40) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL UNIQUE,
    customer_id BIGINT NOT NULL,
    customer_code VARCHAR(64) NOT NULL,
    customer_name VARCHAR(128) NOT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'DRAFT',
    total_amount DECIMAL(18,2) NOT NULL,
    version BIGINT NOT NULL DEFAULT 0,
    created_by BIGINT NOT NULL,
    created_by_name VARCHAR(64) NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    approved_at DATETIME(6) NULL,
    shipped_at DATETIME(6) NULL,
    cancelled_at DATETIME(6) NULL,
    CONSTRAINT fk_sales_customer FOREIGN KEY (customer_id) REFERENCES business_partner(id),
    CONSTRAINT fk_sales_creator FOREIGN KEY (created_by) REFERENCES app_user(id),
    CONSTRAINT ck_sales_status CHECK (status IN ('DRAFT','APPROVED','SHIPPED','CANCELLED')),
    CONSTRAINT ck_sales_amount CHECK (total_amount > 0),
    CONSTRAINT ck_sales_version CHECK (version >= 0),
    INDEX idx_sales_status_id (status,id),
    INDEX idx_sales_customer_id (customer_id,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE sales_order_line (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    sales_order_id BIGINT NOT NULL,
    sku_id BIGINT NOT NULL,
    sku_code VARCHAR(64) NOT NULL,
    sku_name VARCHAR(128) NOT NULL,
    unit VARCHAR(16) NOT NULL,
    quantity INT NOT NULL,
    unit_price DECIMAL(18,2) NOT NULL,
    line_amount DECIMAL(18,2) NOT NULL,
    CONSTRAINT fk_sales_line_order FOREIGN KEY (sales_order_id) REFERENCES sales_order(id),
    CONSTRAINT fk_sales_line_sku FOREIGN KEY (sku_id) REFERENCES sku(id),
    CONSTRAINT ck_sales_line_values CHECK (quantity > 0 AND unit_price > 0 AND line_amount > 0),
    INDEX idx_sales_line_order (sales_order_id,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE sales_order_event (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    sales_order_id BIGINT NOT NULL,
    action VARCHAR(16) NOT NULL,
    operator_id BIGINT NOT NULL,
    operator_name VARCHAR(64) NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    CONSTRAINT fk_sales_event_order FOREIGN KEY (sales_order_id) REFERENCES sales_order(id),
    CONSTRAINT fk_sales_event_operator FOREIGN KEY (operator_id) REFERENCES app_user(id),
    CONSTRAINT ck_sales_event_action CHECK (action IN ('CREATED','UPDATED','APPROVED','CANCELLED','SHIPPED')),
    INDEX idx_sales_event_order (sales_order_id,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE stock_shipment (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    shipment_no VARCHAR(40) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL UNIQUE,
    sales_order_id BIGINT NOT NULL UNIQUE,
    sales_order_no VARCHAR(40) NOT NULL,
    shipped_by BIGINT NOT NULL,
    shipped_by_name VARCHAR(64) NOT NULL,
    shipped_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    CONSTRAINT fk_shipment_order FOREIGN KEY (sales_order_id) REFERENCES sales_order(id),
    CONSTRAINT fk_shipment_operator FOREIGN KEY (shipped_by) REFERENCES app_user(id),
    CONSTRAINT uk_shipment_id_order UNIQUE (id,sales_order_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Keep every historical IN value and its receipt/purchase foreign keys.
-- The composite foreign keys also prevent assigning a valid source to the wrong order.
ALTER TABLE stock_receipt
    ADD CONSTRAINT uk_receipt_id_order UNIQUE (id,purchase_order_id);

ALTER TABLE stock_movement
    DROP FOREIGN KEY fk_movement_receipt,
    DROP FOREIGN KEY fk_movement_purchase;

ALTER TABLE stock_movement
    MODIFY source_id BIGINT NULL,
    MODIFY purchase_order_id BIGINT NULL,
    MODIFY purchase_order_no VARCHAR(40) NULL,
    ADD COLUMN shipment_id BIGINT NULL,
    ADD COLUMN sales_order_id BIGINT NULL,
    ADD COLUMN sales_order_no VARCHAR(40) NULL;

ALTER TABLE stock_movement
    ADD CONSTRAINT fk_movement_receipt FOREIGN KEY (source_id) REFERENCES stock_receipt(id),
    ADD CONSTRAINT fk_movement_purchase FOREIGN KEY (purchase_order_id) REFERENCES purchase_order(id),
    ADD CONSTRAINT fk_movement_shipment FOREIGN KEY (shipment_id) REFERENCES stock_shipment(id),
    ADD CONSTRAINT fk_movement_sales FOREIGN KEY (sales_order_id) REFERENCES sales_order(id),
    ADD CONSTRAINT fk_movement_receipt_order FOREIGN KEY (source_id,purchase_order_id) REFERENCES stock_receipt(id,purchase_order_id),
    ADD CONSTRAINT fk_movement_shipment_order FOREIGN KEY (shipment_id,sales_order_id) REFERENCES stock_shipment(id,sales_order_id),
    ADD CONSTRAINT uk_movement_shipment_sku UNIQUE (type,shipment_id,sku_id),
    ADD CONSTRAINT ck_movement_source CHECK (
        (type='IN' AND source_id IS NOT NULL AND purchase_order_id IS NOT NULL AND purchase_order_no IS NOT NULL
            AND shipment_id IS NULL AND sales_order_id IS NULL AND sales_order_no IS NULL)
        OR
        (type='OUT' AND shipment_id IS NOT NULL AND sales_order_id IS NOT NULL AND sales_order_no IS NOT NULL
            AND source_id IS NULL AND purchase_order_id IS NULL AND purchase_order_no IS NULL)
    );
