package com.erp.finance;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.JsonToken;
import com.fasterxml.jackson.databind.DeserializationContext;
import com.fasterxml.jackson.databind.JsonDeserializer;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import jakarta.validation.constraints.*;
import java.io.IOException;
import java.math.BigDecimal;

public record PaymentInput(
    @NotNull(message="缺少付款请求编号，请重新确认付款")
    @Pattern(regexp="[A-Za-z0-9][A-Za-z0-9._:-]{0,63}",message="付款请求编号须为1至64位字母、数字或._:-，并以字母或数字开头")
    @JsonDeserialize(using=StrictString.class) String requestId,
    @NotNull(message="请输入本次付款金额")
    @Pattern(regexp="[0-9]{1,16}(\\.[0-9]{1,2})?",message="金额须为十进制字符串，最多16位整数及2位小数")
    @DecimalMin(value="0.01",message="付款金额必须大于零")
    @JsonDeserialize(using=StrictString.class) String amount) {
    public BigDecimal normalizedAmount() { return new BigDecimal(amount).setScale(2); }

    // Jackson normally coerces JSON numbers to strings; payments require an explicit decimal string.
    public static class StrictString extends JsonDeserializer<String> {
        @Override public String deserialize(JsonParser parser, DeserializationContext context) throws IOException {
            if (parser.currentToken()!=JsonToken.VALUE_STRING)
                return (String)context.handleUnexpectedToken(String.class,parser);
            return parser.getText();
        }
    }
}
