CREATE TABLE purchase_order (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    order_no VARCHAR(40) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL UNIQUE,
    supplier_id BIGINT NOT NULL,
    supplier_code VARCHAR(64) NOT NULL,
    supplier_name VARCHAR(128) NOT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'DRAFT',
    total_amount DECIMAL(18,2) NOT NULL,
    version BIGINT NOT NULL DEFAULT 0,
    created_by BIGINT NOT NULL,
    created_by_name VARCHAR(64) NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    approved_at DATETIME(6) NULL,
    received_at DATETIME(6) NULL,
    cancelled_at DATETIME(6) NULL,
    CONSTRAINT fk_purchase_supplier FOREIGN KEY (supplier_id) REFERENCES business_partner(id),
    CONSTRAINT fk_purchase_creator FOREIGN KEY (created_by) REFERENCES app_user(id),
    CONSTRAINT ck_purchase_status CHECK (status IN ('DRAFT','APPROVED','RECEIVED','CANCELLED')),
    CONSTRAINT ck_purchase_amount CHECK (total_amount > 0),
    CONSTRAINT ck_purchase_version CHECK (version >= 0),
    INDEX idx_purchase_status_id (status,id),
    INDEX idx_purchase_supplier_id (supplier_id,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE purchase_order_line (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    purchase_order_id BIGINT NOT NULL,
    sku_id BIGINT NOT NULL,
    sku_code VARCHAR(64) NOT NULL,
    sku_name VARCHAR(128) NOT NULL,
    unit VARCHAR(16) NOT NULL,
    quantity INT NOT NULL,
    unit_price DECIMAL(18,2) NOT NULL,
    line_amount DECIMAL(18,2) NOT NULL,
    CONSTRAINT fk_purchase_line_order FOREIGN KEY (purchase_order_id) REFERENCES purchase_order(id),
    CONSTRAINT fk_purchase_line_sku FOREIGN KEY (sku_id) REFERENCES sku(id),
    CONSTRAINT ck_purchase_line_values CHECK (quantity > 0 AND unit_price > 0 AND line_amount > 0),
    INDEX idx_purchase_line_order (purchase_order_id,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE purchase_order_event (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    purchase_order_id BIGINT NOT NULL,
    action VARCHAR(16) NOT NULL,
    operator_id BIGINT NOT NULL,
    operator_name VARCHAR(64) NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    CONSTRAINT fk_purchase_event_order FOREIGN KEY (purchase_order_id) REFERENCES purchase_order(id),
    CONSTRAINT fk_purchase_event_operator FOREIGN KEY (operator_id) REFERENCES app_user(id),
    CONSTRAINT ck_purchase_event_action CHECK (action IN ('CREATED','UPDATED','APPROVED','CANCELLED','RECEIVED')),
    INDEX idx_purchase_event_order (purchase_order_id,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE stock_receipt (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    receipt_no VARCHAR(40) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL UNIQUE,
    purchase_order_id BIGINT NOT NULL UNIQUE,
    purchase_order_no VARCHAR(40) NOT NULL,
    received_by BIGINT NOT NULL,
    received_by_name VARCHAR(64) NOT NULL,
    received_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    CONSTRAINT fk_receipt_order FOREIGN KEY (purchase_order_id) REFERENCES purchase_order(id),
    CONSTRAINT fk_receipt_operator FOREIGN KEY (received_by) REFERENCES app_user(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE stock_movement (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    warehouse_id BIGINT NOT NULL,
    sku_id BIGINT NOT NULL,
    sku_code VARCHAR(64) NOT NULL,
    sku_name VARCHAR(128) NOT NULL,
    unit VARCHAR(16) NOT NULL,
    quantity INT NOT NULL,
    type VARCHAR(8) NOT NULL,
    source_id BIGINT NOT NULL,
    source_no VARCHAR(40) NOT NULL,
    purchase_order_id BIGINT NOT NULL,
    purchase_order_no VARCHAR(40) NOT NULL,
    operator_id BIGINT NOT NULL,
    operator_name VARCHAR(64) NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    CONSTRAINT fk_movement_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouse(id),
    CONSTRAINT fk_movement_sku FOREIGN KEY (sku_id) REFERENCES sku(id),
    CONSTRAINT fk_movement_receipt FOREIGN KEY (source_id) REFERENCES stock_receipt(id),
    CONSTRAINT fk_movement_purchase FOREIGN KEY (purchase_order_id) REFERENCES purchase_order(id),
    CONSTRAINT fk_movement_operator FOREIGN KEY (operator_id) REFERENCES app_user(id),
    CONSTRAINT ck_movement_type_quantity CHECK ((type='IN' AND quantity>0) OR (type='OUT' AND quantity<0)),
    CONSTRAINT uk_movement_receipt_sku UNIQUE (type,source_id,sku_id),
    INDEX idx_movement_sku_time (sku_id,created_at,id),
    INDEX idx_movement_type_time (type,created_at,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE payable (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    purchase_order_id BIGINT NOT NULL UNIQUE,
    supplier_id BIGINT NOT NULL,
    supplier_code VARCHAR(64) NOT NULL,
    supplier_name VARCHAR(128) NOT NULL,
    total_amount DECIMAL(18,2) NOT NULL,
    paid_amount DECIMAL(18,2) NOT NULL DEFAULT 0,
    status VARCHAR(16) NOT NULL DEFAULT 'UNPAID',
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    CONSTRAINT fk_payable_purchase FOREIGN KEY (purchase_order_id) REFERENCES purchase_order(id),
    CONSTRAINT fk_payable_supplier FOREIGN KEY (supplier_id) REFERENCES business_partner(id),
    CONSTRAINT ck_payable_amount CHECK (total_amount>0 AND paid_amount>=0 AND paid_amount<=total_amount),
    CONSTRAINT ck_payable_status CHECK ((status='UNPAID' AND paid_amount=0) OR (status='PARTIAL' AND paid_amount>0 AND paid_amount<total_amount) OR (status='PAID' AND paid_amount=total_amount)),
    INDEX idx_payable_supplier_status (supplier_id,status,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
