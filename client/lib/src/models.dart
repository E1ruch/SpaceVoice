import 'dart:convert';
import 'dart:typed_data';

typedef Json = Map<String, dynamic>;

class Account {
  const Account(this.id, this.name, this.email);
  Account.fromJson(Json json)
    : this(
        json['id'] as String,
        json['display_name'] as String,
        json['email'] as String,
      );

  final String id;
  final String name;
  final String email;
}

class Space {
  const Space(this.id, this.name, this.role, [this.logo]);
  final Uint8List? logo;
  Space.fromJson(Json json)
    : this(
        json['id'] as String,
        json['name'] as String,
        json['role'] as String,
        json['logo'] == null ? null : base64Decode(json['logo'] as String),
      );

  final String id;
  final String name;
  final String role;
}

class Channel {
  const Channel(
    this.id,
    this.spaceId,
    this.name,
    this.kind, {
    this.isPrivate = false,
  });
  Channel.fromJson(Json json)
    : this(
        json['id'] as String,
        json['space_id'] as String,
        json['name'] as String,
        json['kind'] as String,
        isPrivate: json['private'] as bool? ?? false,
      );

  final String id;
  final String spaceId;
  final String name;
  final bool isPrivate;
  final String kind;
  bool get isVoice => kind == 'voice';
}

class Member {
  const Member(this.id, this.name, this.role);
  Member.fromJson(Json json)
    : this(
        json['id'] as String,
        json['display_name'] as String,
        json['role'] as String,
      );

  final String id;
  final String name;
  final String role;
}

class Message {
  const Message(this.seq, this.authorId, this.text, this.createdAt);
  Message.fromJson(Json json)
    : this(
        json['seq'] as int,
        json['author_id'] as String,
        json['text'] as String,
        DateTime.parse(json['created_at'] as String).toLocal(),
      );

  final int seq;
  final String authorId;
  final String text;
  final DateTime createdAt;
}
