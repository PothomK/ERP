FROM maven:3.9-eclipse-temurin-17 AS build
WORKDIR /app
COPY pom.xml .
COPY src ./src
RUN --mount=type=cache,target=/root/.m2 mvn -B -ntp package -DskipTests

FROM eclipse-temurin:17-jre-alpine
RUN addgroup -S erp && adduser -S erp -G erp
WORKDIR /app
COPY --from=build /app/target/erp-api-0.1.0.jar app.jar
USER erp
EXPOSE 8080
ENTRYPOINT ["java", "-jar", "/app/app.jar"]
