import os
import time

try:
    import grpc
    from google.protobuf import descriptor_pb2, descriptor_pool, message_factory
except Exception:  # pragma: no cover - allow DAG to load without optional deps
    grpc = None
    descriptor_pb2 = None
    descriptor_pool = None
    message_factory = None


_email_compose_messages = None


def _get_email_compose_messages():
    global _email_compose_messages
    if _email_compose_messages is not None:
        return _email_compose_messages

    if descriptor_pb2 is None or descriptor_pool is None or message_factory is None:
        raise RuntimeError("protobuf modules are not available")

    file_proto = descriptor_pb2.FileDescriptorProto()
    file_proto.name = "emailcompose_dynamic.proto"
    file_proto.package = "emailcompose"
    file_proto.syntax = "proto3"

    # ComposeResponse
    msg = file_proto.message_type.add()
    msg.name = "ComposeResponse"
    field = msg.field.add()
    field.name = "subject"
    field.number = 1
    field.label = descriptor_pb2.FieldDescriptorProto.LABEL_OPTIONAL
    field.type = descriptor_pb2.FieldDescriptorProto.TYPE_STRING
    field = msg.field.add()
    field.name = "html"
    field.number = 2
    field.label = descriptor_pb2.FieldDescriptorProto.LABEL_OPTIONAL
    field.type = descriptor_pb2.FieldDescriptorProto.TYPE_STRING
    field = msg.field.add()
    field.name = "text"
    field.number = 3
    field.label = descriptor_pb2.FieldDescriptorProto.LABEL_OPTIONAL
    field.type = descriptor_pb2.FieldDescriptorProto.TYPE_STRING

    # ComposeDayShiftRequest
    msg = file_proto.message_type.add()
    msg.name = "ComposeDayShiftRequest"
    field = msg.field.add()
    field.name = "locale"
    field.number = 1
    field.label = descriptor_pb2.FieldDescriptorProto.LABEL_OPTIONAL
    field.type = descriptor_pb2.FieldDescriptorProto.TYPE_STRING
    field = msg.field.add()
    field.name = "app_name"
    field.number = 2
    field.label = descriptor_pb2.FieldDescriptorProto.LABEL_OPTIONAL
    field.type = descriptor_pb2.FieldDescriptorProto.TYPE_STRING
    field = msg.field.add()
    field.name = "members"
    field.number = 3
    field.label = descriptor_pb2.FieldDescriptorProto.LABEL_REPEATED
    field.type = descriptor_pb2.FieldDescriptorProto.TYPE_STRING
    field = msg.field.add()
    field.name = "events"
    field.number = 4
    field.label = descriptor_pb2.FieldDescriptorProto.LABEL_REPEATED
    field.type = descriptor_pb2.FieldDescriptorProto.TYPE_STRING

    pool = descriptor_pool.DescriptorPool()
    pool.Add(file_proto)
    factory = message_factory.MessageFactory(pool)

    def _get_message_class(message_name: str):
        descriptor = pool.FindMessageTypeByName(message_name)
        get_message_class = getattr(message_factory, "GetMessageClass", None)
        if callable(get_message_class):
            return get_message_class(descriptor)

        get_prototype = getattr(factory, "GetPrototype", None)
        if callable(get_prototype):
            return get_prototype(descriptor)

        raise RuntimeError("protobuf message factory does not provide a compatible message class API")

    ComposeDayShiftRequest = _get_message_class("emailcompose.ComposeDayShiftRequest")
    ComposeResponse = _get_message_class("emailcompose.ComposeResponse")

    _email_compose_messages = (ComposeDayShiftRequest, ComposeResponse)
    return _email_compose_messages


def compose_day_shift_email_via_grpc(members, events, locale: str, app_name: str):
    if grpc is None:
        raise RuntimeError("grpc module is not available")
    ComposeDayShiftRequest, ComposeResponse = _get_email_compose_messages()
    addr = os.getenv("EMAIL_COMPOSE_GRPC_ADDR", "email-compose:50051").strip()
    timeout = int(os.getenv("EMAIL_COMPOSE_GRPC_TIMEOUT", "10"))
    max_attempts = int(os.getenv("EMAIL_COMPOSE_GRPC_MAX_ATTEMPTS", "3"))
    retry_delay = float(os.getenv("EMAIL_COMPOSE_GRPC_RETRY_DELAY", "1"))

    req = ComposeDayShiftRequest(
        locale=locale,
        app_name=app_name,
        members=members,
        events=events,
    )

    def _is_retryable_error(exc: Exception) -> bool:
        code = getattr(exc, "code", None)
        if callable(code):
            try:
                if code() == grpc.StatusCode.UNAVAILABLE:
                    return True
            except Exception:
                pass

        message = str(exc).lower()
        retryable_markers = (
            "dns resolution failed",
            "address lookup failed",
            "name not found",
            "hostname lookup error",
            "unavailable",
        )
        return any(marker in message for marker in retryable_markers)

    last_error: Exception | None = None
    for attempt in range(1, max_attempts + 1):
        try:
            with grpc.insecure_channel(addr) as channel:
                method = channel.unary_unary(
                    "/emailcompose.EmailComposer/ComposeDayShift",
                    request_serializer=ComposeDayShiftRequest.SerializeToString,
                    response_deserializer=ComposeResponse.FromString,
                )
                res = method(req, timeout=timeout)
            return res.subject, res.html, res.text
        except Exception as exc:
            last_error = exc
            if attempt >= max_attempts or not _is_retryable_error(exc):
                raise
            time.sleep(retry_delay * (2 ** (attempt - 1)))

    if last_error is not None:
        raise last_error
    raise RuntimeError("email-compose gRPC call failed")
