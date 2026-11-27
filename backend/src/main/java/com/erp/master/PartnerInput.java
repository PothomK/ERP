package com.erp.master;

import com.erp.common.TextValues;
import jakarta.validation.constraints.*;

public record PartnerInput(
    @NotBlank(message = "请输入往来单位编码") @Pattern(regexp = "[A-Z0-9][A-Z0-9._-]{0,63}", message = "编码须为1至64位字母、数字、点、下划线或连字符，且以字母或数字开头") String code,
    @NotBlank(message = "请输入单位名称") @Size(max = 128, message = "单位名称最多128字") String name,
    @NotNull(message = "请选择单位类型") PartnerType type,
    @Size(max = 64, message = "联系人最多64字") String contactName,
    @Size(max = 32, message = "电话最多32字") String phone,
    @NotNull(message = "请选择启停状态") Boolean enabled) {
    public PartnerInput {
        code = TextValues.code(code); name = TextValues.trim(name);
        contactName = TextValues.optional(contactName); phone = TextValues.optional(phone);
    }
}
